import { Router, Request, Response } from 'express';
import {
  getRepositories,
  getRepository,
  addRepository,
  removeRepository,
  reorderRepositories,
  setBranchingStrategy,
} from '../db.js';
import { createGit } from '../git/client.js';
import { clearCache } from '../db/cache.js';
import fs from 'fs';
import { getBranch, listBranches } from '../git/branch.js';
import { BRANCHING_STRATEGIES } from '../git/branching.js';
import { getDateRange } from '../git/dateRange.js';
import { branch } from '../middleware/branch.js';
import { dateRange } from '../middleware/dateRange.js';
import { startAnalyzeAll } from '../queue/analyzeAll.js';

const router = Router();

router.get('/', async (req: Request, res: Response) => {
  try {
    const projectId = req.query.projectId as string | undefined;
    const repositories = await getRepositories(projectId);
    res.json(repositories);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch repositories' });
  }
});

// Get analyze-all job status (must be before /:id to avoid wildcard match)
router.get('/analyze-all/status', async (req: Request, res: Response) => {
  const { jobId } = req.query;
  if (!jobId || typeof jobId !== 'string') {
    return res.status(400).json({ error: 'Job ID is required' });
  }

  const { jobQueue } = await import('../queue/jobQueue.js');
  const job = jobQueue.getJob(jobId);
  if (!job) {
    return res.status(404).json({ error: 'Job not found' });
  }

  res.json(job);
});

// Get all active analyze-all jobs (must be before /:id)
router.get('/analyze-all/active', async (req: Request, res: Response) => {
  const { jobQueue } = await import('../queue/jobQueue.js');
  const activeJobs = jobQueue.getActiveJobs('analyze-all');
  res.json(activeJobs);
});

router.get('/:id', async (req: Request<{ id: string }>, res: Response) => {
  try {
    const repository = await getRepository(req.params.id);
    if (!repository) {
      return res.status(404).json({ error: 'Repository not found' });
    }
    res.json(repository);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch repository' });
  }
});

router.get('/:id/branches', async (req: Request<{ id: string }>, res: Response) => {
  try {
    const repository = await getRepository(req.params.id);
    if (!repository) {
      return res.status(404).json({ error: 'Repository not found' });
    }
    res.json(await listBranches(createGit(repository.path)));
  } catch (error) {
    console.error('Failed to read the branches:', error);
    res.status(500).json({ error: 'Failed to read the branches' });
  }
});

// The strategy is one of BRANCHING_STRATEGIES, or null to detect it
router.put('/:id/branching-strategy', async (req: Request<{ id: string }>, res: Response) => {
  const { strategy } = req.body ?? {};
  if (strategy !== null && !BRANCHING_STRATEGIES.includes(strategy)) {
    return res
      .status(400)
      .json({ error: `Strategy has to be null or one of ${BRANCHING_STRATEGIES.join(', ')}` });
  }
  try {
    const repository = await setBranchingStrategy(req.params.id, strategy ?? undefined);
    if (!repository) {
      return res.status(404).json({ error: 'Repository not found' });
    }
    res.json(repository);
  } catch (error) {
    console.error('Failed to set the branching strategy:', error);
    res.status(500).json({ error: 'Failed to set the branching strategy' });
  }
});

router.post('/', async (req: Request, res: Response) => {
  const { projectId, path, name, replace } = req.body;
  if (!projectId || typeof projectId !== 'string') {
    return res.status(400).json({ error: 'Project ID is required' });
  }
  if (!path || typeof path !== 'string') {
    return res.status(400).json({ error: 'Path is required' });
  }
  try {
    const repository = await addRepository(projectId, path, name, replace);
    res.json(repository);
  } catch (error) {
    res.status(500).json({ error: 'Failed to add repository' });
  }
});

router.delete('/:id', async (req: Request<{ id: string }>, res: Response) => {
  try {
    await removeRepository(req.params.id);
    res.status(204).send();
  } catch (error) {
    res.status(500).json({ error: 'Failed to remove repository' });
  }
});

router.post('/reorder', async (req: Request, res: Response) => {
  const { projectId, repositoryIds } = req.body;
  if (!projectId || typeof projectId !== 'string') {
    return res.status(400).json({ error: 'projectId is required' });
  }
  if (!Array.isArray(repositoryIds) || repositoryIds.length === 0) {
    return res.status(400).json({ error: 'repositoryIds array is required' });
  }
  try {
    await reorderRepositories(projectId, repositoryIds);
    res.status(200).json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to reorder repositories' });
  }
});

router.post('/:id/fetch', async (req: Request<{ id: string }>, res: Response) => {
  try {
    const repository = await getRepository(req.params.id);
    if (!repository) {
      return res.status(404).json({ error: 'Repository not found' });
    }

    // Check if path exists and is a directory
    if (!fs.existsSync(repository.path)) {
      return res.status(400).json({
        error: 'Repository path does not exist',
        path: repository.path,
      });
    }

    const stats = fs.statSync(repository.path);
    if (!stats.isDirectory()) {
      return res.status(400).json({
        error: 'Repository path is not a directory',
        path: repository.path,
      });
    }

    // Initialize git for this repository
    const git = createGit(repository.path);

    // Check if it's a valid git repository
    const isRepo = await git.checkIsRepo();
    if (!isRepo) {
      return res.status(400).json({
        error: 'Path is not a valid Git repository',
        path: repository.path,
      });
    }

    // Get current commit hash before fetch
    const beforeHash = await git.revparse(['HEAD']);

    // Fetch from all remotes (gracefully handle unreachable remotes)
    let fetched = false;
    let fetchError: string | null = null;
    try {
      await git.fetch(['--all', '--prune']);
      fetched = true;
    } catch (error: any) {
      fetchError = error.message || 'Fetch failed';
      console.warn(
        `Remote fetch failed for ${repository.name}, continuing with local data: ${fetchError}`
      );
    }

    // Get current branch
    const currentBranch = await git.revparse(['--abbrev-ref', 'HEAD']);

    // Try to pull changes for current branch (only if fetch succeeded)
    let pulled = false;
    let pullError: string | null = null;
    if (fetched) {
      try {
        const pullResult = await git.pull();
        pulled =
          pullResult.summary.changes > 0 ||
          pullResult.summary.insertions > 0 ||
          pullResult.summary.deletions > 0;
      } catch (error: any) {
        // Pull might fail if there's no upstream or local changes
        pullError = error.message || 'Pull failed';
      }
    }

    // Get commit hash after fetch/pull
    const afterHash = await git.revparse(['HEAD']);

    // Check if there were any changes (trim hashes to handle trailing newlines from simple-git)
    const hasChanges = beforeHash.trim() !== afterHash.trim();

    // Clear cache for this repository to ensure fresh analytics
    if (hasChanges) {
      await clearCache(repository.path);
    }

    res.json({
      success: true,
      repository: {
        id: repository.id,
        name: repository.name,
        path: repository.path,
      },
      changes: {
        fetched,
        pulled,
        hasChanges,
        branch: currentBranch.trim(),
        beforeHash: beforeHash.trim(),
        afterHash: afterHash.trim(),
      },
      fetchError,
      pullError,
      message: hasChanges
        ? `Successfully fetched and updated ${repository.name}`
        : fetched
          ? `Repository ${repository.name} is already up to date`
          : `Could not fetch ${repository.name}, using local data`,
    });
  } catch (error: any) {
    console.error('Error fetching repository:', error);
    res.status(500).json({
      error: 'Failed to fetch repository changes',
      details: error.message,
    });
  }
});

// Run all analyses for a repository
router.post(
  '/:id/analyze-all',
  dateRange,
  branch,
  async (req: Request<{ id: string }>, res: Response) => {
    try {
      const repository = await getRepository(req.params.id);
      if (!repository) {
        return res.status(404).json({ error: 'Repository not found' });
      }
      const jobId = await startAnalyzeAll({ repoId: repository.id }, getDateRange(), getBranch());
      res.json({ jobId, status: 'pending', repoName: repository.name });
    } catch (error: any) {
      console.error('Error starting analyze-all:', error);
      res.status(500).json({
        error: 'Failed to start analysis',
        details: error.message,
      });
    }
  }
);

export default router;
