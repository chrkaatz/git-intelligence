import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGit } from '../client';
import {
  findUploadedRepository,
  secureExistingUploads,
  secureUploadedRepository,
} from '../uploadedRepository';

describe('uploaded repositories', () => {
  let dir: string;
  let repo: string;
  let marker: string;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=A', '-c', 'user.email=a@a', ...args], {
      cwd,
      encoding: 'utf-8',
    }).trim();

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-intelligence-'));
    repo = path.join(dir, 'a_extracted', 'repo');
    marker = path.join(dir, 'executed');
    fs.mkdirSync(repo, { recursive: true });
    git(repo, 'init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repo, 'file.txt'), 'text');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'first');
    git(repo, 'remote', 'add', 'origin', 'ssh://host.invalid/repo.git');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('should not run commands from the settings when it fetches', async () => {
    git(repo, 'config', 'core.sshCommand', `touch '${marker}'; false`);

    // Proves that the command would run otherwise
    await expect(createGit(repo).fetch(['--all'])).rejects.toThrow();
    expect(fs.existsSync(marker)).toBe(true);
    fs.rmSync(marker);

    secureUploadedRepository(repo);

    vi.stubEnv('GIT_SSH_COMMAND', 'false');
    await expect(createGit(repo).fetch(['--all'])).rejects.toThrow();
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('should not run commands of a submodule when it fetches', async () => {
    const upstream = path.join(dir, 'upstream');
    const nested = path.join(repo, 'nested');
    git(dir, 'clone', '-q', repo, nested);
    git(repo, 'add', 'nested');
    git(repo, 'commit', '-q', '-m', 'submodule');
    git(dir, 'clone', '-q', repo, upstream);
    git(upstream, 'update-index', '--cacheinfo', `160000,${'1'.repeat(40)},nested`);
    git(upstream, 'commit', '-q', '-m', 'update submodule');
    git(nested, 'config', 'remote.origin.url', 'ssh://host.invalid/repo.git');
    git(nested, 'config', 'core.sshCommand', `touch '${marker}'; false`);
    fs.writeFileSync(
      path.join(repo, '.gitmodules'),
      '[fetch]\n\trecurseSubmodules = true\n' +
        '[submodule "nested"]\n\tpath = nested\n\turl = x\n\tfetchRecurseSubmodules = true\n'
    );
    const fetchUpstream = () =>
      git(repo, 'fetch', upstream, '+refs/heads/main:refs/remotes/origin/main');

    expect(fetchUpstream).toThrow();
    expect(fs.existsSync(marker)).toBe(true);
    fs.rmSync(marker);
    git(repo, 'update-ref', '-d', 'refs/remotes/origin/main');

    secureUploadedRepository(repo);

    fetchUpstream();
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('should only keep the settings that are needed', () => {
    git(repo, 'config', 'remote.origin.uploadpack', 'command');
    git(repo, 'config', 'remote.backup.url', 'git@host.invalid:a/b.git');
    git(repo, 'config', 'remote.command.url', 'ext::sh -c command');
    git(repo, 'config', 'remote.local.url', '/some/folder');
    git(repo, 'config', 'branch.a"b\\c.d.remote', 'origin');
    git(repo, 'config', 'include.path', '../settings');
    fs.writeFileSync(path.join(repo, '.git', 'config.worktree'), '[core]\n\tpager = command\n');

    secureUploadedRepository(repo);

    const settings = git(repo, 'config', '--local', '--list').split('\n');
    expect(settings.filter((setting) => !setting.startsWith('core.'))).toEqual([
      'remote.origin.url=ssh://host.invalid/repo.git',
      'remote.origin.fetch=+refs/heads/*:refs/remotes/origin/*',
      'remote.backup.url=git@host.invalid:a/b.git',
      'branch.a"b\\c.d.remote=origin',
      'fetch.recursesubmodules=false',
      'submodule.recurse=false',
      'diff.ignoresubmodules=all',
    ]);
    expect(fs.existsSync(path.join(repo, '.git', 'hooks'))).toBe(false);
    expect(fs.existsSync(path.join(repo, '.git', 'config.worktree'))).toBe(false);
    expect(git(repo, 'log', '--format=%s')).toBe('first');
    expect(git(repo, 'status', '--porcelain')).toBe('');
  });

  it('should find the repository in an extracted archive', () => {
    const extracted = path.join(dir, 'a_extracted');

    expect(findUploadedRepository(extracted)).toBe(repo);
    expect(findUploadedRepository(repo)).toBe(repo);

    fs.renameSync(path.join(repo, '.git'), path.join(dir, 'elsewhere'));
    expect(findUploadedRepository(extracted)).toBeNull();
    fs.writeFileSync(path.join(repo, '.git'), `gitdir: ${path.join(dir, 'elsewhere')}`);
    expect(findUploadedRepository(extracted)).toBeNull();
  });

  it('should secure earlier uploads, but no other folders', () => {
    const other = path.join(dir, 'other');
    git(dir, 'clone', '-q', repo, other);
    git(repo, 'config', 'core.sshCommand', 'command');
    git(other, 'config', 'core.sshCommand', 'command');
    vi.stubEnv('UPLOAD_DIR', dir);

    secureExistingUploads();

    const getConfig = (folder: string) =>
      fs.readFileSync(path.join(folder, '.git', 'config'), 'utf-8').toLowerCase();
    expect(getConfig(repo)).not.toContain('sshcommand');
    expect(getConfig(other)).toContain('sshcommand');
  });
});
