import { open, type Db } from 'lowdb';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import fs from 'fs';
import type { DatabaseSchema, Project, Repository, OllamaSettings } from './types.js';

export type Database = Db<DatabaseSchema>;

// lowdb only accepts .jsonl files. Setups from before version 8 have a DB_FILE_PATH that ends
// in .json: they get a file with the same name next to it.
function getDbFile(): string {
  const { dir, name } = path.parse(path.resolve(process.env.DB_FILE_PATH || 'db.jsonl'));
  return path.join(dir, `${name}.jsonl`);
}

// Default Ollama settings
const defaultOllamaSettings: OllamaSettings = {
  enabled: false,
  host: 'localhost',
  port: 11434,
  model: 'llama3',
  timeout: 120000, // 2 minutes default (can be increased up to 3-5 minutes for complex analyses)
};

// Default data structure
export const defaultData: DatabaseSchema = {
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
  readinessDiagnosticsCache: {},
  ollamaSettings: defaultOllamaSettings,
  schemaVersion: 10, // Current schema version
};

let db: Database | null = null;

export async function getDb(): Promise<Database> {
  if (!db) {
    const dbFile = getDbFile();
    fs.mkdirSync(path.dirname(dbFile), { recursive: true });
    const database = open(dbFile, fs.existsSync(dbFile) ? defaultData : readInitialData(dbFile));
    database.update(migrate);
    db = database;
  }
  return db;
}

/**
 * Data for a new database file: that of an older version if there is any.
 * The older file stays as it is.
 */
function readInitialData(dbFile: string): DatabaseSchema {
  // Not caught if it can't be read: starting empty would look like the data is lost
  const jsonFile = dbFile.replace(/\.jsonl$/, '.json');
  if (fs.existsSync(jsonFile)) {
    const data = JSON.parse(fs.readFileSync(jsonFile, 'utf-8'));
    console.log(`Copied ${jsonFile} to ${dbFile}. The old file is no longer used.`);
    return data;
  }

  // The first version stored repositories as projects
  const projectsFile = path.join(path.dirname(dbFile), 'projects.json');
  if (fs.existsSync(projectsFile)) {
    try {
      const projects = JSON.parse(fs.readFileSync(projectsFile, 'utf-8'));
      const data = { ...defaultData, projects, schemaVersion: undefined };
      migrateToSchemaV2(data);
      console.log(`Migrated ${projectsFile} to ${dbFile}`);
      return data;
    } catch (error) {
      console.error('Failed to migrate projects.json:', error);
    }
  }

  return defaultData;
}

function migrate(data: DatabaseSchema): void {
  const migrations: [number, (data: DatabaseSchema) => void][] = [
    [2, migrateToSchemaV2],
    [3, migrateToSchemaV3],
    [4, migrateToSchemaV4],
    [5, migrateToSchemaV5],
    [6, migrateToSchemaV6],
    [7, migrateToSchemaV7],
    [8, migrateToSchemaV8],
    [9, migrateToSchemaV9],
    [10, migrateToSchemaV10],
  ];
  for (const [version, migrateToVersion] of migrations) {
    if (!data.schemaVersion || data.schemaVersion < version) {
      console.log(`Migrating database to schema version ${version}...`);
      migrateToVersion(data);
      data.schemaVersion = version;
    }
  }

  // Ensure structure exists
  data.projects ??= [];
  data.repositories ??= [];
  data.analysisCache ??= {};
  data.codebaseHealthCache ??= {};
  data.ollamaSettings ??= defaultOllamaSettings;
}

// Convert old schema (projects as repositories) to new schema
export function migrateToSchemaV2(data: DatabaseSchema): void {
  const oldProjects = (data.projects ?? []) as (Project & Partial<Repository>)[];
  if (!oldProjects.some((p) => p.path)) {
    return;
  }

  const now = new Date().toISOString();
  const defaultProject: Project = {
    id: uuidv4(),
    name: 'Default Project',
    description: 'Migrated from old structure',
    createdAt: now,
    updatedAt: now,
  };
  data.repositories = oldProjects.map((p) => ({
    id: p.id || uuidv4(),
    projectId: defaultProject.id,
    path: p.path!,
    name: p.name || path.basename(p.path!),
    createdAt: p.createdAt || now,
    updatedAt: p.updatedAt || now,
  }));
  data.projects = [defaultProject];
}

// Add order field to projects
export function migrateToSchemaV3(data: DatabaseSchema): void {
  data.projects?.forEach((project, index) => {
    project.order ??= index;
  });
}

// Add order field to repositories, counted within each project
export function migrateToSchemaV4(data: DatabaseSchema): void {
  const counts = new Map<string, number>();
  data.repositories?.forEach((repository) => {
    const index = counts.get(repository.projectId) ?? 0;
    repository.order ??= index;
    counts.set(repository.projectId, index + 1);
  });
}

// Add Ollama settings
export function migrateToSchemaV5(data: DatabaseSchema): void {
  data.ollamaSettings ??= defaultOllamaSettings;
}

// Add readiness diagnostics cache
export function migrateToSchemaV6(data: DatabaseSchema): void {
  data.readinessDiagnosticsCache ??= {};
}

// Drop results with wrong activity times and file types. Cached results stay valid until a
// repository has new commits, so a fix to an analysis only shows after its cache is dropped.
export function migrateToSchemaV7(data: DatabaseSchema): void {
  data.analysisCache = {};
  data.developerAnalyticsCache = {};
}

// Drop repository evolution results: the growth curve was the wrong way round, and they only
// covered the last 12 months
export function migrateToSchemaV8(data: DatabaseSchema): void {
  data.repositoryEvolutionCache = {};
  dropAIInsights(data, 'repository-evolution');
}

// Drop developer analytics: the churn was counted for the wrong authors
export function migrateToSchemaV9(data: DatabaseSchema): void {
  data.developerAnalyticsCache = {};
  dropAIInsights(data, 'developer-analytics');
}

// Drop the results about branches, which have another format
export function migrateToSchemaV10(data: DatabaseSchema): void {
  data.technicalDebtCache = {};
  data.codebaseHealthCache = {};
  dropAIInsights(data, 'technical-debt-indicators');
  dropAIInsights(data, 'codebase-health');
}

function dropAIInsights(data: DatabaseSchema, analysisType: string): void {
  for (const [key, entry] of Object.entries(data.aiInsightsCache ?? {})) {
    if (entry.analysisType === analysisType) {
      delete data.aiInsightsCache?.[key];
    }
  }
}

// Reset database instance (useful for testing)
export function resetDb(): void {
  db?.close();
  db = null;
}
