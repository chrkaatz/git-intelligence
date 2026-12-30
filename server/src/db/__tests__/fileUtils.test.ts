import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as path from 'path';

// Mock fs module
vi.mock('fs', () => {
  const fs = { existsSync: vi.fn(), rmSync: vi.fn() };
  return { ...fs, default: fs };
});

// Import after mocks
import * as fs from 'fs';
import { deleteUploadedFolder } from '../fileUtils';

const mockExistsSync = vi.mocked(fs.existsSync);
const mockRmSync = vi.mocked(fs.rmSync);

describe('fileUtils', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('deleteUploadedFolder', () => {
    it('should not throw when called with any path', () => {
      // Basic test that function doesn't throw
      expect(() => deleteUploadedFolder('/any/path')).not.toThrow();
      expect(() => deleteUploadedFolder('/test/server/uploads/repo')).not.toThrow();
      expect(() => deleteUploadedFolder('/home/user/local-repo')).not.toThrow();
    });

    it('should NOT delete folder if it is outside uploads directory', () => {
      const repoPath = '/home/user/local-repo';
      mockExistsSync.mockReturnValue(true);

      deleteUploadedFolder(repoPath);

      // The function checks if path is in uploads before calling existsSync
      // So existsSync should not be called for paths outside uploads
      expect(mockExistsSync).not.toHaveBeenCalled();
      expect(mockRmSync).not.toHaveBeenCalled();
    });

    it('should handle path that starts with uploads but is not a subdirectory', () => {
      const repoPath = '/test/server/uploads-backup'; // Different directory
      mockExistsSync.mockReturnValue(true);

      deleteUploadedFolder(repoPath);

      // Should NOT delete because it's not actually in uploads
      expect(mockRmSync).not.toHaveBeenCalled();
    });

    it('should delete the whole extracted folder of a nested repository in UPLOAD_DIR', () => {
      vi.stubEnv('UPLOAD_DIR', '/data/uploads');
      mockExistsSync.mockReturnValue(true);

      deleteUploadedFolder('/data/uploads/abc123_extracted/my-repo');

      expect(mockRmSync).toHaveBeenCalledExactlyOnceWith('/data/uploads/abc123_extracted', {
        recursive: true,
        force: true,
      });
    });

    it('should NOT delete anything in UPLOAD_DIR that was not extracted from an upload', () => {
      vi.stubEnv('UPLOAD_DIR', '/data/uploads');
      mockExistsSync.mockReturnValue(true);

      deleteUploadedFolder('/data/uploads');
      deleteUploadedFolder('/data/uploads/my-repo');
      deleteUploadedFolder('/data/other_extracted/my-repo');

      expect(mockRmSync).not.toHaveBeenCalled();
    });

    it('should handle errors gracefully without throwing', () => {
      const cwd = process.cwd();
      const repoPath = path.join(cwd, 'uploads', 'abc123_extracted');
      mockExistsSync.mockReturnValue(true);
      mockRmSync.mockImplementation(() => {
        throw new Error('Permission denied');
      });

      // Should not throw - errors are caught and logged
      expect(() => deleteUploadedFolder(repoPath)).not.toThrow();
    });
  });
});
