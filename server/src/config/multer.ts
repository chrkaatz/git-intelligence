import multer from 'multer';
import { getUploadDir } from './uploads.js';

// Configure multer for file uploads
export const upload = multer({
  dest: getUploadDir(),
  limits: {
    fileSize: 100 * 1024 * 1024, // 100MB limit
  },
});
