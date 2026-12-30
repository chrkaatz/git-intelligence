import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGit } from '../client';

describe('createGit', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-intelligence-'));
    execFileSync('git', ['init', '-q'], { cwd: dir });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('should fetch with the GIT_SSH_COMMAND of the server', async () => {
    const calledFile = path.join(dir, 'called');
    vi.stubEnv('GIT_SSH_COMMAND', `touch '${calledFile}'; false`);
    execFileSync('git', ['remote', 'add', 'origin', 'ssh://example.invalid/repo.git'], {
      cwd: dir,
    });

    await expect(createGit(dir).fetch(['--all'])).rejects.toThrow();

    expect(fs.existsSync(calledFile)).toBe(true);
  });
});
