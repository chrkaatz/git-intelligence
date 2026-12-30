import type { NextFunction, Request, Response } from 'express';
import { getRepository } from '../db.js';
import { DEFAULT_BRANCH, listBranches, runWithBranch } from '../git/branch.js';
import { createGit } from '../git/client.js';

/**
 * Applies the query parameter "branch" to every analysis that the request starts. It is a branch
 * of the repository, or DEFAULT_BRANCH, which is the only one that also works for projects.
 */
export async function branch(req: Request<any>, res: Response, next: NextFunction): Promise<void> {
  const name = req.query.branch;
  if (name === undefined || name === '') {
    next();
    return;
  }
  if (typeof name !== 'string') {
    res.status(400).json({ error: '"branch" has to be the name of one branch' });
    return;
  }
  if (name !== DEFAULT_BRANCH && !(await hasBranch(req.query.repoId ?? req.params.id, name))) {
    res.status(404).json({ error: `Branch "${name}" not found` });
    return;
  }
  runWithBranch(name, () => next());
}

async function hasBranch(repoId: unknown, name: string): Promise<boolean> {
  const repository = typeof repoId === 'string' ? await getRepository(repoId) : null;
  if (!repository) return false;
  try {
    return (await listBranches(createGit(repository.path))).branches.includes(name);
  } catch (error) {
    console.error(`Failed to read the branches of ${repository.path}:`, error);
    return false;
  }
}
