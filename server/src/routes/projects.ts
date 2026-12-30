import { Router, Request, Response } from 'express';
import {
  getProjects,
  getProject,
  addProject,
  updateProject,
  removeProject,
  reorderProjects,
  getRepositories,
} from '../db.js';
import { getBranch } from '../git/branch.js';
import { getDateRange } from '../git/dateRange.js';
import { branch } from '../middleware/branch.js';
import { dateRange } from '../middleware/dateRange.js';
import { startAnalyzeAll } from '../queue/analyzeAll.js';

const router = Router();

router.get('/', async (req: Request, res: Response) => {
  try {
    const projects = await getProjects();
    res.json(projects);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch projects' });
  }
});

router.get('/:id', async (req: Request<{ id: string }>, res: Response) => {
  try {
    const project = await getProject(req.params.id);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }
    res.json(project);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch project' });
  }
});

router.post('/', async (req: Request, res: Response) => {
  const { name, description } = req.body;
  if (!name || typeof name !== 'string') {
    return res.status(400).json({ error: 'Name is required' });
  }
  try {
    const project = await addProject(name, description);
    res.json(project);
  } catch (error) {
    res.status(500).json({ error: 'Failed to add project' });
  }
});

router.put('/:id', async (req: Request<{ id: string }>, res: Response) => {
  const { name, description } = req.body;
  try {
    const project = await updateProject(req.params.id, { name, description });
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }
    res.json(project);
  } catch (error) {
    res.status(500).json({ error: 'Failed to update project' });
  }
});

router.delete('/:id', async (req: Request<{ id: string }>, res: Response) => {
  try {
    await removeProject(req.params.id);
    res.status(204).send();
  } catch (error) {
    res.status(500).json({ error: 'Failed to remove project' });
  }
});

router.post('/reorder', async (req: Request, res: Response) => {
  const { projectIds } = req.body;
  if (!Array.isArray(projectIds) || projectIds.length === 0) {
    return res.status(400).json({ error: 'projectIds array is required' });
  }
  try {
    await reorderProjects(projectIds);
    res.status(200).json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to reorder projects' });
  }
});

// Run all analyses for a project (batch for all repositories)
router.post(
  '/:id/analyze-all',
  dateRange,
  branch,
  async (req: Request<{ id: string }>, res: Response) => {
    try {
      const project = await getProject(req.params.id);
      if (!project) {
        return res.status(404).json({ error: 'Project not found' });
      }
      if ((await getRepositories(project.id)).length === 0) {
        return res.status(400).json({ error: 'Project has no repositories' });
      }
      const jobId = await startAnalyzeAll({ projectId: project.id }, getDateRange(), getBranch());
      res.json({ jobId, status: 'pending', projectName: project.name });
    } catch (error: any) {
      console.error('Error starting project analyze-all:', error);
      res.status(500).json({
        error: 'Failed to start project analysis',
        details: error.message,
      });
    }
  }
);

export default router;
