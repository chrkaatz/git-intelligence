import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { EXTRACTED_SUFFIX, getUploadDir, PARTIAL_SUFFIX } from '../config/uploads.js';
import { addRepository, getProject, getRepositories } from '../db.js';
import type { Repository } from '../db/types.js';
import { createGit } from './client.js';
import { REMOTE_URL, secureUploadedRepository } from './uploadedRepository.js';

export interface CloneStatus {
  id: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  /** What git is doing, like "Receiving objects" */
  step?: string;
  /** Percentage of the step */
  progress?: number;
  error?: string;
  repository?: Repository;
}

interface Clone extends CloneStatus {
  projectId: string;
  url: string;
  child?: ChildProcess;
}

/** An error to show to the user, with the HTTP status to answer with */
export class CloneError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400
  ) {
    super(message);
  }
}

// Git reports its progress all the time, so it hangs if there is none for this long
const STALL_TIMEOUT_MS = 5 * 60 * 1000;
const KEEP_FINISHED_MS = 60 * 60 * 1000;
const ACCESS_TOKEN = /^(gh[a-z]_|github_pat_|glpat-)/;

const clones = new Map<string, Clone>();

/**
 * Checks the address of a repository, and returns it with the name of the repository
 */
export function parseCloneUrl(input: string): { url: string; name: string } {
  const url = input.trim();
  if (!REMOTE_URL.test(url) || /[\s\p{Cc}]/u.test(url)) {
    throw new CloneError(
      'Enter the full address of a repository, like https://github.com/owner/repository.git or git@github.com:owner/repository.git'
    );
  }

  let repoPath = url.slice(url.indexOf(':') + 1);
  if (url.includes('://')) {
    const parsed = URL.parse(url);
    if (!parsed) throw new CloneError('This is not a valid address');
    // It would be stored in the settings of the repository
    if (parsed.password || ACCESS_TOKEN.test(parsed.username)) {
      throw new CloneError(
        'Remove the password or token from the address. Private repositories use the login that Git has on this computer.'
      );
    }
    repoPath = parsed.pathname;
  }

  const name = normalizeUrl(repoPath).split('/').pop();
  if (!name) throw new CloneError('The address has no repository name');
  return { url, name };
}

function normalizeUrl(url: string): string {
  return url.replace(/\/+$/, '').replace(/\.git$/, '');
}

/**
 * Starts to clone a repository, and adds it to the project when it is done
 */
export async function startClone(
  projectId: string,
  input: string,
  name?: string
): Promise<CloneStatus> {
  const parsed = parseCloneUrl(input);
  if (!(await getProject(projectId))) {
    throw new CloneError('Project not found', 404);
  }
  const isSame = (url?: string) => url && normalizeUrl(url) === normalizeUrl(parsed.url);
  const existing = (await getRepositories(projectId)).find((r) => isSame(r.url));
  if (existing) {
    throw new CloneError(
      `This repository is already in the project as "${existing.name}". Fetch it to get the latest changes.`,
      409
    );
  }
  // Nothing may be awaited between this and clones.set
  for (const other of clones.values()) {
    if (other.status === 'running' && other.projectId === projectId && isSame(other.url)) {
      throw new CloneError('This repository is already being cloned', 409);
    }
  }

  const clone: Clone = { id: uuidv4(), status: 'running', projectId, url: parsed.url };
  clones.set(clone.id, clone);

  runClone(clone, name || parsed.name)
    .catch((error) => {
      if (clone.status === 'cancelled') return;
      clone.status = 'failed';
      clone.error = error instanceof CloneError ? error.message : 'Failed to clone the repository';
      console.error('Failed to clone a repository:', error);
    })
    .finally(() => {
      setTimeout(() => clones.delete(clone.id), KEEP_FINISHED_MS).unref();
    });

  return toStatus(clone);
}

export function getClone(id: string): CloneStatus | null {
  const clone = clones.get(id);
  return clone ? toStatus(clone) : null;
}

/**
 * Stops a running clone. Its files are removed when git has ended.
 */
export function cancelClone(id: string): CloneStatus | null {
  const clone = clones.get(id);
  if (!clone) return null;
  if (clone.status === 'running') {
    clone.status = 'cancelled';
    if (clone.child) stop(clone.child);
  }
  return toStatus(clone);
}

function toStatus({ id, status, step, progress, error, repository }: Clone): CloneStatus {
  return { id, status, step, progress, error, repository };
}

async function runClone(clone: Clone, name: string): Promise<void> {
  const base = path.join(getUploadDir(), `clone-${clone.id}`);
  const partialPath = base + PARTIAL_SUFFIX;
  const finalPath = base + EXTRACTED_SUFFIX;
  try {
    fs.mkdirSync(partialPath, { recursive: true });
    const repoPath = path.join(partialPath, 'repository');
    await runGitClone(clone, repoPath);
    secureUploadedRepository(repoPath);

    await createGit(repoPath)
      .revparse(['--verify', 'HEAD'])
      .catch(() => {
        throw new CloneError('The repository has no commits on its default branch');
      });
    if (!(await getProject(clone.projectId))) {
      throw new CloneError('The project was removed in the meantime');
    }
    if (clone.status === 'cancelled') return;

    fs.renameSync(partialPath, finalPath);
    clone.repository = await addRepository(
      clone.projectId,
      path.join(finalPath, 'repository'),
      name,
      false,
      clone.url
    );
    clone.status = 'completed';
  } catch (error) {
    fs.rmSync(finalPath, { recursive: true, force: true });
    throw error;
  } finally {
    fs.rmSync(partialPath, { recursive: true, force: true });
  }
}

/**
 * Not run through createGit, as that can neither detach git from the terminal, nor stop the
 * processes that git starts for the download.
 */
function runGitClone(clone: Clone, repoPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'git',
      ['clone', '--progress', '--no-recurse-submodules', '--', clone.url, repoPath],
      {
        // Without a terminal, git and ssh fail instead of waiting for a password
        detached: true,
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          GIT_ALLOW_PROTOCOL: 'http:https:ssh:git', // also for redirects
          GIT_LFS_SKIP_SMUDGE: '1', // large files are not analyzed
          LC_ALL: 'C', // for getErrorMessage
        },
      }
    );
    clone.child = child;

    let output = '';
    let stalled = false;
    const stallTimeout = setTimeout(() => {
      stalled = true;
      stop(child);
    }, STALL_TIMEOUT_MS);

    child.stderr.setEncoding('utf-8');
    child.stderr.on('data', (data: string) => {
      stallTimeout.refresh();
      output = (output + data).slice(-10_000);
      const last = [...data.matchAll(/([A-Z][a-z]+ [a-z]+): +(\d+)%/g)].pop();
      if (last) {
        clone.step = last[1];
        clone.progress = Number(last[2]);
      }
    });
    child.on('error', (error) => {
      clearTimeout(stallTimeout);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(stallTimeout);
      if (code === 0) resolve();
      else if (stalled) reject(new CloneError('The server stopped answering'));
      else reject(new CloneError(getErrorMessage(output)));
    });
  });
}

/** Stops git with the processes that it started */
function stop(child: ChildProcess): void {
  try {
    if (process.platform === 'win32' || !child.pid) child.kill();
    else process.kill(-child.pid, 'SIGTERM');
  } catch {
    // It has already ended
  }
}

export function getErrorMessage(output: string): string {
  if (/host key verification failed/i.test(output)) {
    return 'SSH does not know this server yet. Connect to it once in a terminal to accept its key, then try again.';
  }
  if (
    /could not read (username|password)|authentication failed|permission denied|repository .*not found|access denied|error: 40[134]/i.test(
      output
    )
  ) {
    return 'The repository does not exist, or Git on this computer has no access to it. For private repositories, check that "git clone" works in a terminal without asking for a password.';
  }
  if (/could not resolve host/i.test(output)) {
    return 'The server was not found. Check the address and your connection.';
  }
  if (/no space left/i.test(output)) {
    return 'There is not enough disk space for this repository';
  }
  const reason = output
    .split(/[\r\n]+/)
    .filter((line) => line.startsWith('fatal: '))
    .pop();
  return reason
    ? `Git could not clone the repository: ${reason.slice('fatal: '.length)}`
    : 'Git could not clone the repository';
}
