import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getOllamaSettings, updateOllamaSettings } from '../settings';
import { getDb, resetDb } from '../database';
import { createTestDb } from './helpers';
import type { OllamaSettings } from '../types';

// Mock the database module
vi.mock('../database', async () => {
  const actual = await vi.importActual('../database');
  return {
    ...actual,
    getDb: vi.fn(),
  };
});

const mockGetDb = vi.mocked(getDb);

describe('settings', () => {
  let testDb: ReturnType<typeof createTestDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetAllMocks();
    resetDb();
    testDb = createTestDb();
    mockGetDb.mockResolvedValue(testDb as any);
  });

  describe('getOllamaSettings', () => {
    it('should return default settings when no settings exist', async () => {
      const settings = await getOllamaSettings();

      expect(settings).toEqual({
        enabled: false,
        host: 'localhost',
        port: 11434,
        model: 'llama3',
        timeout: 120000,
      });
    });

    it('should return existing settings when they exist', async () => {
      const existingSettings: OllamaSettings = {
        enabled: true,
        host: '192.168.1.100',
        port: 11435,
        model: 'mistral',
        timeout: 60000,
      };

      testDb.update((draft) => {
        draft.ollamaSettings = existingSettings;
      });

      const settings = await getOllamaSettings();
      expect(settings).toEqual(existingSettings);
    });

    it('should initialize and save defaults if settings do not exist', async () => {
      testDb.update((draft) => {
        delete draft.ollamaSettings;
      });

      const settings = await getOllamaSettings();

      expect(settings).toEqual({
        enabled: false,
        host: 'localhost',
        port: 11434,
        model: 'llama3',
        timeout: 120000,
      });

      // Verify settings were saved
      expect(testDb.data.ollamaSettings).toEqual(settings);
    });
  });

  describe('updateOllamaSettings', () => {
    it('should update all settings', async () => {
      const updates: Partial<OllamaSettings> = {
        enabled: true,
        host: '192.168.1.100',
        port: 11435,
        model: 'mistral',
        timeout: 60000,
      };

      const updated = await updateOllamaSettings(updates);

      expect(updated).toEqual({
        enabled: true,
        host: '192.168.1.100',
        port: 11435,
        model: 'mistral',
        timeout: 60000,
      });

      // Verify settings were saved
      expect(testDb.data.ollamaSettings).toEqual(updated);
    });

    it('should update partial settings', async () => {
      testDb.update((draft) => {
        // Set initial settings
        draft.ollamaSettings = {
          enabled: false,
          host: 'localhost',
          port: 11434,
          model: 'llama3',
          timeout: 120000,
        };
      });

      const updates: Partial<OllamaSettings> = {
        enabled: true,
        model: 'mistral',
      };

      const updated = await updateOllamaSettings(updates);

      expect(updated.enabled).toBe(true);
      expect(updated.model).toBe('mistral');
      expect(updated.host).toBe('localhost'); // Should keep existing value
      expect(updated.port).toBe(11434); // Should keep existing value
    });

    it('should throw error for invalid port (too low)', async () => {
      const updates: Partial<OllamaSettings> = {
        port: 0,
      };

      await expect(updateOllamaSettings(updates)).rejects.toThrow(
        'Port must be between 1 and 65535'
      );
    });

    it('should throw error for invalid port (too high)', async () => {
      const updates: Partial<OllamaSettings> = {
        port: 65536,
      };

      await expect(updateOllamaSettings(updates)).rejects.toThrow(
        'Port must be between 1 and 65535'
      );
    });

    it('should throw error for invalid timeout (too low)', async () => {
      const updates: Partial<OllamaSettings> = {
        timeout: 500,
      };

      await expect(updateOllamaSettings(updates)).rejects.toThrow(
        'Timeout must be between 1000ms (1 second) and 300000ms (5 minutes)'
      );
    });

    it('should throw error for invalid timeout (too high)', async () => {
      const updates: Partial<OllamaSettings> = {
        timeout: 400000,
      };

      await expect(updateOllamaSettings(updates)).rejects.toThrow(
        'Timeout must be between 1000ms (1 second) and 300000ms (5 minutes)'
      );
    });

    it('should throw error for invalid timeout (zero)', async () => {
      const updates: Partial<OllamaSettings> = {
        timeout: 0,
      };

      await expect(updateOllamaSettings(updates)).rejects.toThrow(
        'Timeout must be between 1000ms (1 second) and 300000ms (5 minutes)'
      );
    });

    it('should throw error for empty host (empty string)', async () => {
      testDb.update((draft) => {
        // First set up initial settings
        draft.ollamaSettings = {
          enabled: false,
          host: 'localhost',
          port: 11434,
          model: 'llama3',
          timeout: 120000,
        };
      });

      const updates: Partial<OllamaSettings> = {
        host: '', // Empty string should fail
      };

      await expect(updateOllamaSettings(updates)).rejects.toThrow('Host cannot be empty');
    });

    it('should throw error for empty host (whitespace only)', async () => {
      testDb.update((draft) => {
        // First set up initial settings
        draft.ollamaSettings = {
          enabled: false,
          host: 'localhost',
          port: 11434,
          model: 'llama3',
          timeout: 120000,
        };
      });

      const updates: Partial<OllamaSettings> = {
        host: '   ', // Whitespace only should fail
      };

      await expect(updateOllamaSettings(updates)).rejects.toThrow('Host cannot be empty');
    });

    it('should throw error for empty model (empty string)', async () => {
      testDb.update((draft) => {
        // First set up initial settings
        draft.ollamaSettings = {
          enabled: false,
          host: 'localhost',
          port: 11434,
          model: 'llama3',
          timeout: 120000,
        };
      });

      const updates: Partial<OllamaSettings> = {
        model: '', // Empty string should fail
      };

      await expect(updateOllamaSettings(updates)).rejects.toThrow('Model name cannot be empty');
    });

    it('should throw error for empty model (whitespace only)', async () => {
      testDb.update((draft) => {
        // First set up initial settings
        draft.ollamaSettings = {
          enabled: false,
          host: 'localhost',
          port: 11434,
          model: 'llama3',
          timeout: 120000,
        };
      });

      const updates: Partial<OllamaSettings> = {
        model: '   ', // Whitespace only should fail
      };

      await expect(updateOllamaSettings(updates)).rejects.toThrow('Model name cannot be empty');
    });

    it('should use defaults when updating from empty database', async () => {
      testDb.update((draft) => {
        delete draft.ollamaSettings;
      });

      const updates: Partial<OllamaSettings> = {
        enabled: true,
      };

      const updated = await updateOllamaSettings(updates);

      expect(updated.enabled).toBe(true);
      expect(updated.host).toBe('localhost');
      expect(updated.port).toBe(11434);
      expect(updated.model).toBe('llama3');
      expect(updated.timeout).toBe(120000);
    });
  });
});
