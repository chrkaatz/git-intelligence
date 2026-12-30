import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGit } from '../../git/client';
import { getLatestCommitHash } from '../../git/utils';
import { runWithTimeout } from '../runWithTimeout';

describe('runWithTimeout', () => {
  let repo: string;

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'git-intelligence-'));
    execFileSync('git', ['init', '-q'], { cwd: repo });
  });

  afterEach(() => {
    fs.rmSync(repo, { recursive: true, force: true });
  });

  it('should return the result of a step that finishes in time', async () => {
    const step = () => createGit(repo).checkIsRepo();

    await expect(runWithTimeout(step, 10_000, 'Step')).resolves.toBe(true);
  });

  it('should kill the running git process when the step times out', async () => {
    const outputClosed = vi.fn();
    const step = () =>
      createGit(repo)
        .outputHandler((_command, stdout) => stdout.on('close', outputClosed))
        // Waits for input that never comes
        .raw(['cat-file', '--batch-check']);

    await expect(runWithTimeout(step, 500, 'Step')).rejects.toThrow('Step timed out after 1s');

    await expect.poll(() => outputClosed.mock.calls.length).toBe(1);
  });

  it('should not let a timed-out step go on to the cache', async () => {
    let cacheError: unknown;
    let stepDone: Promise<void> | undefined;
    const step = () => {
      stepDone = (async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
        await getLatestCommitHash(repo).catch((error) => (cacheError = error));
      })();
      return stepDone;
    };

    await expect(runWithTimeout(step, 20, 'Step')).rejects.toThrow('timed out');
    await stepDone;

    expect(cacheError).toMatchObject({ message: expect.stringContaining('timed out') });
  });
});
