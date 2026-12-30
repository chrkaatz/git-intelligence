import { AsyncLocalStorage } from 'async_hooks';
import { simpleGit, type SimpleGit } from 'simple-git';

const abortContext = new AsyncLocalStorage<AbortSignal>();

/**
 * Runs fn so that every git process it starts through createGit is killed when signal aborts
 */
export function runWithGitAbort<T>(signal: AbortSignal, fn: () => Promise<T>): Promise<T> {
  return abortContext.run(signal, fn);
}

/**
 * Throws the abort reason if the current analysis was aborted
 */
export function throwIfGitAborted(): void {
  abortContext.getStore()?.throwIfAborted();
}

export function createGit(repoPath: string): SimpleGit {
  const abort = abortContext.getStore();
  return abort ? simpleGit(repoPath, { abort }) : simpleGit(repoPath);
}
