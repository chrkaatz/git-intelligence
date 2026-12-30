import path from 'path';
import fs from 'fs';
import { EXTRACTED_SUFFIX, getUploadDir } from '../config/uploads.js';

/**
 * Deletes the folder an uploaded archive was extracted to, given the path of its repository.
 * The repository can be nested in that folder. Any other path is a local repository
 * and is never deleted.
 */
export function deleteUploadedFolder(repoPath: string): void {
  try {
    const uploadDir = getUploadDir();
    const [folder] = path.relative(uploadDir, path.resolve(repoPath)).split(path.sep);
    if (!folder.endsWith(EXTRACTED_SUFFIX)) return;

    const extractedPath = path.join(uploadDir, folder);
    if (fs.existsSync(extractedPath)) {
      fs.rmSync(extractedPath, { recursive: true, force: true });
      console.log(`Deleted uploaded folder: ${extractedPath}`);
    }
  } catch (error) {
    // Log error but don't throw - we don't want to fail repository/project deletion if folder deletion fails
    console.error(`Failed to delete uploaded folder ${repoPath}:`, error);
  }
}
