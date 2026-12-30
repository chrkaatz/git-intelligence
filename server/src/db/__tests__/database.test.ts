import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  getDb,
  resetDb,
  migrateToSchemaV2,
  migrateToSchemaV3,
  migrateToSchemaV4,
  migrateToSchemaV5,
  migrateToSchemaV6,
  migrateToSchemaV7,
  migrateToSchemaV8,
  migrateToSchemaV9,
  migrateToSchemaV10,
  defaultData,
} from '../database';
import type { DatabaseSchema } from '../types';

describe('database', () => {
  let dir: string;
  const file = (name: string) => path.join(dir, name);
  const writeJson = (name: string, data: unknown) =>
    fs.writeFileSync(file(name), JSON.stringify(data));

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-intelligence-db-'));
    vi.stubEnv('DB_FILE_PATH', file('db.json'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    resetDb();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  describe('getDb', () => {
    it('should return same instance on subsequent calls', async () => {
      const [db1, db2] = await Promise.all([getDb(), getDb()]);

      expect(db1).toBe(db2);
    });

    it('should create a default database if there is none', async () => {
      const db = await getDb();

      expect(db.data).toEqual(defaultData);
      expect(fs.readdirSync(dir)).toEqual(['db.jsonl']);
    });

    it('should create the directory of the database file', async () => {
      vi.stubEnv('DB_FILE_PATH', file('new/folder/data.jsonl'));

      await getDb();

      expect(fs.existsSync(file('new/folder/data.jsonl'))).toBe(true);
    });

    it('should keep changes after it is opened again', async () => {
      const db = await getDb();
      db.update((draft) => {
        draft.projects.push({ id: '1', name: 'Project' });
      });
      resetDb();

      expect((await getDb()).data.projects).toEqual([{ id: '1', name: 'Project' }]);
    });

    it('should copy the data of an older db.json and leave that file as it is', async () => {
      const oldData = {
        ...defaultData,
        projects: [{ id: '1', name: 'Project', order: 0 }],
        repositories: [{ id: '2', projectId: '1', path: '/repo', name: 'repo', order: 0 }],
        riskAnalyticsCache: { '/repo': { analytics: { a: 1 }, cachedAt: '', repoPath: '/repo' } },
      };
      writeJson('db.json', oldData);

      const db = await getDb();

      expect(db.data).toEqual(oldData);
      expect(JSON.parse(fs.readFileSync(file('db.json'), 'utf-8'))).toEqual(oldData);
    });

    it('should not read db.json again once the data was copied', async () => {
      writeJson('db.json', { ...defaultData, projects: [{ id: '1', name: 'Old' }] });
      (await getDb()).update((draft) => {
        draft.projects = [];
      });
      resetDb();

      expect((await getDb()).data.projects).toEqual([]);
    });

    it('should not start with an empty database if db.json is damaged', async () => {
      fs.writeFileSync(file('db.json'), '{"projects": [');

      await expect(getDb()).rejects.toThrow();
      expect(fs.existsSync(file('db.jsonl'))).toBe(false);
    });

    it('should run all migrations for old data', async () => {
      writeJson('db.json', {
        projects: [{ id: 'old-1', path: '/old/repo1', name: 'Old Repo 1' }],
      });

      const { data } = await getDb();

      expect(data.schemaVersion).toBe(defaultData.schemaVersion);
      expect(data.projects).toMatchObject([{ name: 'Default Project', order: 0 }]);
      expect(data.repositories).toMatchObject([{ id: 'old-1', path: '/old/repo1', order: 0 }]);
      expect(data.ollamaSettings).toEqual(defaultData.ollamaSettings);
      expect(data.codebaseHealthCache).toEqual({});
    });

    it('should migrate from old projects.json if it exists', async () => {
      writeJson('projects.json', [
        { id: 'old-1', path: '/old/repo1', name: 'Old Repo 1' },
        { id: 'old-2', path: '/old/repo2' },
      ]);

      const { data } = await getDb();

      expect(data.projects).toMatchObject([{ name: 'Default Project' }]);
      expect(data.repositories).toMatchObject([
        { id: 'old-1', name: 'Old Repo 1', order: 0 },
        { id: 'old-2', name: 'repo2', order: 1 },
      ]);
    });

    it('should start with an empty database if projects.json is damaged', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      fs.writeFileSync(file('projects.json'), 'not json');

      expect((await getDb()).data).toEqual(defaultData);
    });
  });

  describe('migrateToSchemaV2', () => {
    it('should migrate old schema projects to repositories', () => {
      const data: DatabaseSchema = {
        projects: [
          {
            id: 'old-1',
            name: 'Old Repo 1',
            path: '/old/repo1',
          } as any,
          {
            id: 'old-2',
            name: 'Old Repo 2',
            path: '/old/repo2',
          } as any,
        ],
        repositories: [],
        analysisCache: {},
        codebaseHealthCache: {},
      };

      migrateToSchemaV2(data);

      expect(data.projects).toHaveLength(1);
      expect(data.projects[0].name).toBe('Default Project');
      expect(data.repositories).toHaveLength(2);
      expect(data.repositories[0].path).toBe('/old/repo1');
      expect(data.repositories[1].path).toBe('/old/repo2');
    });

    it('should not migrate if projects do not have path field', () => {
      const data: DatabaseSchema = {
        projects: [
          {
            id: '1',
            name: 'Project 1',
          },
        ],
        repositories: [],
        analysisCache: {},
        codebaseHealthCache: {},
      };

      migrateToSchemaV2(data);

      expect(data.projects).toHaveLength(1);
      expect(data.projects[0].name).toBe('Project 1');
      expect(data.repositories).toHaveLength(0);
    });

    it('should handle empty projects array', () => {
      const data = { ...defaultData };

      migrateToSchemaV2(data);

      expect(data.projects).toEqual([]);
    });
  });

  describe('migrateToSchemaV3 and V4', () => {
    it('should number projects, and repositories within their project', () => {
      const repository = (projectId: string) => ({ id: '', projectId, path: '', name: '' });
      const data: DatabaseSchema = {
        ...defaultData,
        projects: [
          { id: 'a', name: 'A' },
          { id: 'b', name: 'B', order: 5 },
        ],
        repositories: [repository('a'), repository('b'), repository('a')],
      };

      migrateToSchemaV3(data);
      migrateToSchemaV4(data);

      expect(data.projects.map((p) => p.order)).toEqual([0, 5]);
      expect(data.repositories.map((r) => r.order)).toEqual([0, 0, 1]);
    });
  });

  describe('migrateToSchemaV5', () => {
    it('should add Ollama settings to database', () => {
      const data: DatabaseSchema = {
        projects: [],
        repositories: [],
        analysisCache: {},
        codebaseHealthCache: {},
        schemaVersion: 4,
      };

      migrateToSchemaV5(data);

      expect(data.ollamaSettings).toBeDefined();
      expect(data.ollamaSettings).toEqual({
        enabled: false,
        host: 'localhost',
        port: 11434,
        model: 'llama3',
        timeout: 120000,
      });
    });

    it('should preserve existing Ollama settings if they exist', () => {
      const existingSettings = {
        enabled: true,
        host: '192.168.1.100',
        port: 11435,
        model: 'mistral',
        timeout: 60000,
      };
      const data: DatabaseSchema = {
        projects: [],
        repositories: [],
        analysisCache: {},
        codebaseHealthCache: {},
        ollamaSettings: existingSettings,
        schemaVersion: 4,
      };

      migrateToSchemaV5(data);

      expect(data.ollamaSettings).toEqual(existingSettings);
    });
  });

  describe('migrateToSchemaV6', () => {
    it('should initialize readiness diagnostics cache', () => {
      const data: DatabaseSchema = {
        projects: [],
        repositories: [],
        analysisCache: {},
        codebaseHealthCache: {},
        technicalDebtCache: {},
        developerAnalyticsCache: {},
        riskAnalyticsCache: {},
        busFactorCache: {},
        repositoryEvolutionCache: {},
        socialNetworkAnalysisCache: {},
        ollamaSettings: {
          enabled: false,
          host: 'localhost',
          port: 11434,
          model: 'llama3',
          timeout: 120000,
        },
        schemaVersion: 5,
      };

      migrateToSchemaV6(data);

      expect(data.readinessDiagnosticsCache).toEqual({});
    });
  });

  describe('migrateToSchemaV7', () => {
    it('should drop only the cached results that were wrong', () => {
      const project = { id: '1', name: 'P', createdAt: '', updatedAt: '' };
      const data = {
        projects: [project],
        repositories: [],
        analysisCache: { '/repo': { stats: {}, cachedAt: '', repoPath: '/repo' } },
        developerAnalyticsCache: { '/repo': { analytics: {}, cachedAt: '', repoPath: '/repo' } },
        codebaseHealthCache: { '/repo': { health: {}, cachedAt: '', repoPath: '/repo' } },
        schemaVersion: 6,
      } as unknown as DatabaseSchema;

      migrateToSchemaV7(data);

      expect(data.analysisCache).toEqual({});
      expect(data.developerAnalyticsCache).toEqual({});
      expect(data.codebaseHealthCache).toHaveProperty('/repo');
      expect(data.projects).toEqual([project]);
    });
  });

  describe('migrateToSchemaV8', () => {
    it('should drop the repository evolution and its insights', () => {
      const data = {
        analysisCache: { '/repo': {} },
        repositoryEvolutionCache: { '/repo': {} },
        aiInsightsCache: {
          '/repo:repository-evolution': { analysisType: 'repository-evolution' },
          '/repo:codebase-health': { analysisType: 'codebase-health' },
        },
      } as unknown as DatabaseSchema;

      migrateToSchemaV8(data);

      expect(data.repositoryEvolutionCache).toEqual({});
      expect(Object.keys(data.aiInsightsCache!)).toEqual(['/repo:codebase-health']);
      expect(data.analysisCache).toHaveProperty('/repo');
    });
  });

  describe('migrateToSchemaV9', () => {
    it('should drop the developer analytics and their insights', () => {
      const data = {
        analysisCache: { '/repo': {} },
        developerAnalyticsCache: { '/repo': {} },
        aiInsightsCache: {
          '/repo:developer-analytics': { analysisType: 'developer-analytics' },
          '/repo:codebase-health': { analysisType: 'codebase-health' },
        },
      } as unknown as DatabaseSchema;

      migrateToSchemaV9(data);

      expect(data.developerAnalyticsCache).toEqual({});
      expect(Object.keys(data.aiInsightsCache!)).toEqual(['/repo:codebase-health']);
      expect(data.analysisCache).toHaveProperty('/repo');
    });
  });

  describe('migrateToSchemaV10', () => {
    it('should drop the results about branches', () => {
      const data = {
        analysisCache: { '/repo': {} },
        technicalDebtCache: { '/repo': {} },
        codebaseHealthCache: { '/repo': {} },
      } as unknown as DatabaseSchema;

      migrateToSchemaV10(data);

      expect(data).toEqual({
        analysisCache: { '/repo': {} },
        technicalDebtCache: {},
        codebaseHealthCache: {},
      });
    });
  });
});
