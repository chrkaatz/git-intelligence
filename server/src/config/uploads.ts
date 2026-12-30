import path from 'path';

/** Suffix of the folders that uploaded archives are extracted to */
export const EXTRACTED_SUFFIX = '_extracted';

export function getUploadDir(): string {
  return path.resolve(process.env.UPLOAD_DIR || 'uploads');
}
