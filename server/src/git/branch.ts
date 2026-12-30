import { AsyncLocalStorage } from 'async_hooks';
import type { SimpleGit } from 'simple-git';

/**
 * Stands for the default branch of each repository. Not a possible name of a branch.
 */
export const DEFAULT_BRANCH = ':default';

export interface BranchList {
  branches: string[];
  defaultBranch: string | null; // Only null without any branches
}

// Undefined for all branches
const branchContext = new AsyncLocalStorage<string | undefined>();

/**
 * Runs fn so that every analysis in it only covers this branch
 */
export function runWithBranch<T>(branch: string | undefined, fn: () => T): T {
  return branchContext.run(branch, fn);
}

export function getBranch(): string | undefined {
  return branchContext.getStore();
}

/**
 * To be added to cache keys. Empty for all branches.
 */
export function getBranchKey(): string {
  const branch = getBranch();
  return branch ? `|${branch}` : '';
}

export interface BranchTip {
  hash: string;
  date: number; // In seconds
  author: string;
  // If the local branch and the one on origin differ, the older one of them
  otherHash?: string;
}

export async function readBranches(git: SimpleGit) {
  const refs = await git.raw([
    'for-each-ref',
    '--format=%(refname)%00%(objectname)%00%(committerdate:unix)%00%(symref)%00%(HEAD)%00%(authorname)',
    'refs/heads/',
    'refs/remotes/',
  ]);

  const branches = new Map<string, BranchTip>();
  let remoteDefault: string | undefined;
  let checkedOut: string | undefined;
  for (const line of refs.split('\n')) {
    const [ref, hash, timestamp, symref, head, author] = line.split('\0');
    if (!hash) continue;
    const name = getBranchName(ref);
    if (symref) {
      if (ref === 'refs/remotes/origin/HEAD') remoteDefault = getBranchName(symref);
      continue;
    }
    if (head === '*') checkedOut = name;
    // A local branch is often behind the one on origin, or ahead of it. The newer one counts.
    const date = Number(timestamp);
    const other = branches.get(name);
    const tip: BranchTip = { hash, date, author };
    if (!other) {
      branches.set(name, tip);
    } else if (hash !== other.hash) {
      const [newer, older] = date > other.date ? [tip, other] : [other, tip];
      branches.set(name, { ...newer, otherHash: older.hash });
    }
  }

  const newest = [...branches].sort((a, b) => b[1].date - a[1].date)[0]?.[0];
  const defaultBranch =
    [remoteDefault, 'main', 'master', checkedOut, newest].find(
      (name) => name && branches.has(name)
    ) ?? null;
  return { branches, defaultBranch };
}

// Branches of other remotes than origin keep the name of the remote
function getBranchName(ref: string): string {
  return ref.replace(/^refs\/(heads|remotes\/origin|remotes)\//, '');
}

export async function listBranches(git: SimpleGit): Promise<BranchList> {
  const { branches, defaultBranch } = await readBranches(git);
  return { branches: [...branches.keys()].sort((a, b) => a.localeCompare(b)), defaultBranch };
}

/**
 * The latest commit of the selected branch, or null for all branches. The name of the branch is
 * never passed on to git, only this hash.
 */
export async function getBranchCommit(git: SimpleGit): Promise<string | null> {
  const branch = getBranch();
  if (!branch) return null;
  const { branches, defaultBranch } = await readBranches(git);
  const name = branch === DEFAULT_BRANCH ? defaultBranch : branch;
  if (!name) return null;
  const commit = branches.get(name);
  if (!commit) throw new Error(`Branch "${name}" not found`);
  return commit.hash;
}

/**
 * Arguments for git log: the selected branch or all of them. Every log that counts commits needs
 * them.
 */
export async function getBranchArgs(git: SimpleGit): Promise<string[]> {
  return [(await getBranchCommit(git)) ?? '--all'];
}

/**
 * The commit whose files are analyzed: the selected branch, or what is checked out
 */
export async function getFilesCommit(git: SimpleGit): Promise<string> {
  return (await getBranchCommit(git)) ?? 'HEAD';
}

/**
 * The files of the selected branch, or what is checked out, one per line
 */
export async function listFiles(git: SimpleGit): Promise<string> {
  const commit = await getBranchCommit(git);
  return git.raw(commit ? ['ls-tree', '-r', '--name-only', commit] : ['ls-files']);
}
