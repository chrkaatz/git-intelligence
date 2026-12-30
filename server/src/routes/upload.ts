import { Router, Request, Response } from 'express';
import AdmZip from 'adm-zip';
import path from 'path';
import fs from 'fs';
import { CheckRepoActions } from 'simple-git';
import { createGit } from '../git/client.js';
import { findUploadedRepository, secureUploadedRepository } from '../git/uploadedRepository.js';
import { upload } from '../config/multer.js';
import { EXTRACTED_SUFFIX } from '../config/uploads.js';
import { addRepository } from '../db.js';

const router = Router();

router.post('/', upload.single('file'), async (req: Request, res: Response) => {
  console.log('Upload request received');

  if (!req.file) {
    console.error('No file in upload request');
    return res.status(400).json({ error: 'No file uploaded' });
  }

  console.log('File received:', req.file.originalname, req.file.size, 'bytes');

  // Parse form fields from multipart/form-data
  const projectId = req.body?.projectId?.trim();
  const repoName = req.body?.name?.trim() || undefined;
  const replace = req.body?.replace === 'true' || req.body?.replace === true;

  if (!projectId) {
    return res.status(400).json({ error: 'Project ID is required' });
  }

  console.log('Project ID:', projectId, 'Repository name:', repoName, 'Replace:', replace);

  let extractPath: string | null = null;

  try {
    const zip = new AdmZip(req.file.path);
    const uploadBaseDir = path.dirname(req.file.path);
    extractPath = path.join(uploadBaseDir, req.file.filename + EXTRACTED_SUFFIX);

    // Create directory if it doesn't exist
    if (!fs.existsSync(extractPath)) {
      fs.mkdirSync(extractPath, { recursive: true });
    }

    zip.extractAllTo(extractPath, true);

    // Clean up zip file
    fs.unlinkSync(req.file.path);

    // Validate that this is actually a git repository. It has to be the root of one, as git
    // would otherwise use a repository in a parent folder.
    const repoPath = findUploadedRepository(extractPath);
    if (repoPath) {
      secureUploadedRepository(repoPath);
    }

    if (!repoPath || !(await createGit(repoPath).checkIsRepo(CheckRepoActions.IS_REPO_ROOT))) {
      // Clean up extracted files
      if (extractPath && fs.existsSync(extractPath)) {
        fs.rmSync(extractPath, { recursive: true, force: true });
      }
      return res.status(400).json({
        error:
          'The uploaded archive does not contain a valid Git repository. Please ensure the ZIP file contains a repository with a .git directory.',
      });
    }

    console.log('Adding repository to database...');
    const repository = await addRepository(projectId, repoPath, repoName, replace);
    console.log('Repository added successfully:', repository.id);

    res.json(repository);
  } catch (error: any) {
    console.error('Upload error:', error);
    console.error('Error stack:', error?.stack);

    // Clean up extracted files on error
    if (extractPath && fs.existsSync(extractPath)) {
      try {
        fs.rmSync(extractPath, { recursive: true, force: true });
        console.log('Cleaned up extracted files');
      } catch (cleanupError) {
        console.error('Failed to clean up extracted files:', cleanupError);
      }
    }

    // Provide more specific error messages
    const errorMessage = error?.message || 'Failed to process upload';
    const statusCode = error?.statusCode || 500;

    res.status(statusCode).json({
      error: errorMessage.includes('Not a git repository')
        ? 'The uploaded archive does not contain a valid Git repository.'
        : errorMessage,
    });
  }
});

export default router;
