import { runWithGitAbort } from '../git/client.js';

/**
 * Runs an analysis step, and stops its git processes when it takes longer than timeoutMs
 */
export async function runWithTimeout<T>(
  fn: () => Promise<T>,
  timeoutMs: number,
  stepName: string
): Promise<T> {
  const controller = new AbortController();
  let timeoutId: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      runWithGitAbort(controller.signal, fn),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          const error = new Error(`${stepName} timed out after ${Math.round(timeoutMs / 1000)}s`);
          reject(error);
          controller.abort(error);
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timeoutId);
  }
}
