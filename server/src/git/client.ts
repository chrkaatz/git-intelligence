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

// simple-git drops these variables unless they are allowed by name. They hold the user's own
// connection and login settings, like the GIT_SSH_COMMAND in docker-compose.ssh.yml.
const ALLOWED_ENVIRONMENT = [
  'GIT_ASKPASS',
  'GIT_CONFIG_GLOBAL',
  'GIT_CONFIG_SYSTEM',
  'GIT_PROXY_COMMAND',
  'GIT_SSH',
  'GIT_SSH_COMMAND',
  'GIT_SSH_VARIANT',
  'GIT_SSL_CAINFO',
  'GIT_SSL_NO_VERIFY',
  'GIT_TERMINAL_PROMPT',
  'SSH_ASKPASS',
];

/**
 * Every git command has to go through this. To read authors in a log, use %aN and %aE instead of
 * %an and %ae, as these apply the .mailmap of the repository.
 */
export function createGit(repoPath: string): SimpleGit {
  const abort = abortContext.getStore();
  return simpleGit(repoPath, {
    allowEnvironment: ALLOWED_ENVIRONMENT,
    ...(abort ? { abort } : {}),
  });
}
