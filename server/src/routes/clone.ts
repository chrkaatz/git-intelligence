import { Router, type Request, type Response } from 'express';
import { cancelClone, CloneError, getClone, startClone } from '../git/clone.js';

const router = Router();

// Answers right away, as a clone can take minutes. Its status tells when it is done.
router.post('/', async (req: Request, res: Response) => {
  const { projectId, url, name } = req.body ?? {};
  if (!projectId || typeof projectId !== 'string') {
    return res.status(400).json({ error: 'Project ID is required' });
  }
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ error: 'URL is required' });
  }
  if (name !== undefined && typeof name !== 'string') {
    return res.status(400).json({ error: 'Name has to be a text' });
  }
  try {
    res.status(202).json(await startClone(projectId, url, name?.trim()));
  } catch (error) {
    if (error instanceof CloneError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('Failed to start a clone:', error);
    res.status(500).json({ error: 'Failed to clone the repository' });
  }
});

router.get('/:id', (req: Request<{ id: string }>, res: Response) => {
  const clone = getClone(req.params.id);
  if (!clone) return res.status(404).json({ error: 'Clone not found' });
  res.json(clone);
});

router.delete('/:id', (req: Request<{ id: string }>, res: Response) => {
  const clone = cancelClone(req.params.id);
  if (!clone) return res.status(404).json({ error: 'Clone not found' });
  res.json(clone);
});

export default router;
