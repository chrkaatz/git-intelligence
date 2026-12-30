import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { getDb } from './database.js';
import { getBranchesHash, getLatestCommitHash } from '../git/utils.js';
import { getBranch, getBranchKey } from '../git/branch.js';
import { judgeBranches } from '../git/branching.js';
import { getDateRangeKey } from '../git/dateRange.js';
import { getBranchingStrategy } from './repositories.js';
import type { DatabaseSchema } from './types.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const ANALYSIS_MAX_AGE_MS = 30 * DAY_MS;
const AI_INSIGHTS_MAX_AGE_MS = DAY_MS;

// Every cache is keyed by repository path, except for the AI insights,
// which are keyed by `${repoPath}:${analysisType}`. Results for a date range or a branch have it at the end.
const CACHE_NAMES = [
  'analysisCache',
  'developerAnalyticsCache',
  'riskAnalyticsCache',
  'busFactorCache',
  'repositoryEvolutionCache',
  'socialNetworkAnalysisCache',
  'readinessDiagnosticsCache',
  'codebaseHealthCache',
  'technicalDebtCache',
  'aiInsightsCache',
] as const satisfies (keyof DatabaseSchema)[];

type CacheName = (typeof CACHE_NAMES)[number];

interface CacheEntry {
  cachedAt: string;
  repoPath?: string;
  latestCommitHash?: string;
  hasDateRange?: boolean;
  branch?: string;
}

/**
 * The latest commit hash. If there is a .mailmap, a hash of it is added, because it changes the
 * authors in every analysis, even before it is committed. withBranches also adds one of all branches,
 * as they can be deleted or merged without a new commit.
 */
async function getRepositoryVersion(
  repoPath: string,
  withBranches: boolean
): Promise<string | null> {
  let commitHash = await getLatestCommitHash(repoPath);
  if (!commitHash) {
    return null;
  }
  if (withBranches) {
    commitHash += `:${await getBranchesHash(repoPath)}`;
  }
  try {
    const mailmap = fs.readFileSync(path.join(repoPath, '.mailmap'));
    return `${commitHash}:${createHash('sha256').update(mailmap).digest('hex')}`;
  } catch {
    return commitHash;
  }
}

function dependsOnBranches(cacheName: CacheName, baseKey: string): boolean {
  return (
    cacheName === 'technicalDebtCache' ||
    cacheName === 'codebaseHealthCache' ||
    (cacheName === 'aiInsightsCache' && baseKey.endsWith(':technical-debt-indicators'))
  );
}

/**
 * Reads a value from a cache, and removes it when it is outdated.
 * It is valid as long as the repository has no new commits and the same .mailmap. maxAgeMs only
 * counts when the commit hash was not available, neither now nor when the value was cached.
 */
async function readCache(
  cacheName: CacheName,
  baseKey: string,
  repoPath: string,
  valueField: string,
  maxAgeMs: number
): Promise<any | null> {
  const key = baseKey + getDateRangeKey() + getBranchKey();
  const database = await getDb();
  const cached: CacheEntry | undefined = database.data[cacheName]?.[key];
  if (!cached) {
    return null;
  }

  const currentCommitHash = await getRepositoryVersion(
    repoPath,
    dependsOnBranches(cacheName, baseKey)
  );
  const isValid =
    currentCommitHash || cached.latestCommitHash
      ? currentCommitHash === cached.latestCommitHash
      : Date.now() - new Date(cached.cachedAt).getTime() <= maxAgeMs;

  if (!isValid) {
    database.update((draft) => {
      delete draft[cacheName]?.[key];
    });
    return null;
  }

  // A plain copy, as the data in the database is read-only
  const value = (cached as unknown as Record<string, unknown>)[valueField];
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

async function writeCache(
  cacheName: CacheName,
  baseKey: string,
  repoPath: string,
  value: Record<string, unknown>
): Promise<void> {
  const rangeKey = getDateRangeKey();
  const key = baseKey + rangeKey + getBranchKey();
  const database = await getDb();
  const latestCommitHash = await getRepositoryVersion(
    repoPath,
    dependsOnBranches(cacheName, baseKey)
  );
  const entry = {
    ...value,
    cachedAt: new Date().toISOString(),
    repoPath,
    latestCommitHash: latestCommitHash || undefined,
    hasDateRange: rangeKey ? true : undefined,
    branch: getBranch(),
  };
  database.update((draft) => {
    // Not in one statement, as lowdb loses changes to the value of ??=
    draft[cacheName] ??= {};
    const cache = draft[cacheName] as Record<string, CacheEntry>;
    // A range like "last 30 days" is another one every day, and branches get deleted, so the
    // old ones would pile up
    for (const [oldKey, old] of Object.entries(cache)) {
      const age = Date.now() - new Date(old.cachedAt).getTime();
      const maxAge = old.hasDateRange ? DAY_MS : old.branch ? ANALYSIS_MAX_AGE_MS : Infinity;
      if (old.repoPath === repoPath && age > maxAge) {
        delete cache[oldKey];
      }
    }
    cache[key] = entry;
  });
}

export async function getCachedStats(
  repoPath: string,
  maxAgeMs: number = ANALYSIS_MAX_AGE_MS
): Promise<any | null> {
  return readCache('analysisCache', repoPath, repoPath, 'stats', maxAgeMs);
}

export async function setCachedStats(repoPath: string, stats: any): Promise<void> {
  await writeCache('analysisCache', repoPath, repoPath, { stats });
}

export async function getCachedDeveloperAnalytics(
  repoPath: string,
  maxAgeMs: number = ANALYSIS_MAX_AGE_MS
): Promise<any | null> {
  return readCache('developerAnalyticsCache', repoPath, repoPath, 'analytics', maxAgeMs);
}

export async function setCachedDeveloperAnalytics(repoPath: string, analytics: any): Promise<void> {
  await writeCache('developerAnalyticsCache', repoPath, repoPath, { analytics });
}

export async function getCachedRiskAnalytics(
  repoPath: string,
  maxAgeMs: number = ANALYSIS_MAX_AGE_MS
): Promise<any | null> {
  return readCache('riskAnalyticsCache', repoPath, repoPath, 'analytics', maxAgeMs);
}

export async function setCachedRiskAnalytics(repoPath: string, analytics: any): Promise<void> {
  await writeCache('riskAnalyticsCache', repoPath, repoPath, { analytics });
}

export async function getCachedBusFactorAndOwnership(
  repoPath: string,
  maxAgeMs: number = ANALYSIS_MAX_AGE_MS
): Promise<any | null> {
  return readCache('busFactorCache', repoPath, repoPath, 'analytics', maxAgeMs);
}

export async function setCachedBusFactorAndOwnership(
  repoPath: string,
  analytics: any
): Promise<void> {
  await writeCache('busFactorCache', repoPath, repoPath, { analytics });
}

export async function getCachedRepositoryEvolution(
  repoPath: string,
  maxAgeMs: number = ANALYSIS_MAX_AGE_MS
): Promise<any | null> {
  return readCache('repositoryEvolutionCache', repoPath, repoPath, 'evolution', maxAgeMs);
}

export async function setCachedRepositoryEvolution(
  repoPath: string,
  evolution: any
): Promise<void> {
  await writeCache('repositoryEvolutionCache', repoPath, repoPath, { evolution });
}

export async function getCachedSocialNetworkAnalysis(
  repoPath: string,
  maxAgeMs: number = ANALYSIS_MAX_AGE_MS
): Promise<any | null> {
  return readCache('socialNetworkAnalysisCache', repoPath, repoPath, 'analysis', maxAgeMs);
}

export async function setCachedSocialNetworkAnalysis(
  repoPath: string,
  analysis: any
): Promise<void> {
  await writeCache('socialNetworkAnalysisCache', repoPath, repoPath, { analysis });
}

export async function getCachedReadinessDiagnostics(
  repoPath: string,
  maxAgeMs: number = ANALYSIS_MAX_AGE_MS
): Promise<any | null> {
  return readCache('readinessDiagnosticsCache', repoPath, repoPath, 'diagnostics', maxAgeMs);
}

export async function setCachedReadinessDiagnostics(
  repoPath: string,
  diagnostics: any
): Promise<void> {
  await writeCache('readinessDiagnosticsCache', repoPath, repoPath, { diagnostics });
}

export async function getCachedCodebaseHealth(
  repoPath: string,
  maxAgeMs: number = ANALYSIS_MAX_AGE_MS
): Promise<any | null> {
  return readCache('codebaseHealthCache', repoPath, repoPath, 'health', maxAgeMs);
}

export async function setCachedCodebaseHealth(repoPath: string, health: any): Promise<void> {
  await writeCache('codebaseHealthCache', repoPath, repoPath, { health });
}

export async function getCachedTechnicalDebtIndicators(
  repoPath: string,
  maxAgeMs: number = ANALYSIS_MAX_AGE_MS
): Promise<any | null> {
  const cached = await readCache('technicalDebtCache', repoPath, repoPath, 'indicators', maxAgeMs);
  if (!cached?.branching) {
    return cached;
  }
  // The age of the branches and the strategy that was set may be others by now
  const branching = judgeBranches(cached.branching, await getBranchingStrategy(repoPath));
  return { ...cached, branching };
}

export async function setCachedTechnicalDebtIndicators(
  repoPath: string,
  indicators: any
): Promise<void> {
  await writeCache('technicalDebtCache', repoPath, repoPath, { indicators });
}

/**
 * Get cached AI insights for a repository and analysis type
 * @param analysisType Analysis type (e.g., 'codebase-health', 'developer-analytics')
 */
export async function getCachedAIInsights(
  repoPath: string,
  analysisType: string,
  maxAgeMs: number = AI_INSIGHTS_MAX_AGE_MS
): Promise<string | null> {
  const key = `${repoPath}:${analysisType}`;
  return readCache('aiInsightsCache', key, repoPath, 'insights', maxAgeMs);
}

export async function setCachedAIInsights(
  repoPath: string,
  analysisType: string,
  insights: string
): Promise<void> {
  const key = `${repoPath}:${analysisType}`;
  await writeCache('aiInsightsCache', key, repoPath, { insights, analysisType });
}

export async function clearCachedAIInsights(repoPath: string, analysisType: string): Promise<void> {
  const key = `${repoPath}:${analysisType}${getDateRangeKey()}${getBranchKey()}`;
  const database = await getDb();
  database.update((draft) => {
    delete draft.aiInsightsCache?.[key];
  });
}

/**
 * Removes everything that is cached for a repository. For use in database.update.
 */
export function removeRepositoryCache(draft: DatabaseSchema, repoPath: string): void {
  for (const cacheName of CACHE_NAMES) {
    const cache = (draft[cacheName] ?? {}) as Record<string, CacheEntry>;
    for (const [key, entry] of Object.entries(cache)) {
      if (entry.repoPath === repoPath) {
        delete cache[key];
      }
    }
  }
}

export async function clearCache(repoPath?: string): Promise<void> {
  const database = await getDb();
  database.update((draft) => {
    if (repoPath) {
      removeRepositoryCache(draft, repoPath);
      return;
    }
    for (const cacheName of CACHE_NAMES) {
      draft[cacheName] = {};
    }
  });
}
