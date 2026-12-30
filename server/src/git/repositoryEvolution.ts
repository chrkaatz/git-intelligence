import { createGit } from './client.js';
import {
  getRepositories,
  getCachedRepositoryEvolution,
  setCachedRepositoryEvolution,
  getCachedAIInsights,
  setCachedAIInsights,
  clearCachedAIInsights,
  getOllamaSettings,
} from '../db.js';
import { generateInsights } from '../services/aiAnalysis.js';
import type {
  RepositoryEvolution,
  CommitFrequency,
  ReleaseInfo,
  GrowthCurve,
  ChangeBurst,
  ChurnMetrics,
  CrossRepoRepositoryEvolution,
} from './types.js';

export async function getRepositoryEvolution(
  repoPath: string,
  useCache: boolean = true,
  includeAIInsights?: boolean,
  sinceMonths: number = 12
): Promise<RepositoryEvolution> {
  const normalizedSinceMonths = Number.isFinite(sinceMonths)
    ? Math.max(0, Math.floor(sinceMonths))
    : 12;
  const useTimeWindow = normalizedSinceMonths > 0;
  const sinceArg = useTimeWindow ? `--since=${normalizedSinceMonths} months ago` : null;
  const allowCache = useCache && normalizedSinceMonths === 12;

  // If recalculating (useCache=false), clear AI insights cache for this analysis type
  if (!allowCache) {
    await clearCachedAIInsights(repoPath, 'repository-evolution');
  }

  // Check cache first
  if (allowCache) {
    const cached = await getCachedRepositoryEvolution(repoPath); // Uses default 30-day TTL as fallback
    if (cached) {
      // If AI insights are requested, check cache first, then generate if needed
      if (includeAIInsights) {
        try {
          const ollamaSettings = await getOllamaSettings();
          if (ollamaSettings.enabled) {
            // Check for cached AI insights first
            const cachedInsights = await getCachedAIInsights(repoPath, 'repository-evolution');
            if (cachedInsights) {
              return { ...cached, aiInsights: cachedInsights };
            }
            // Generate new insights if not cached
            const insights = await generateInsights('repository-evolution', cached, ollamaSettings);
            // Cache the insights
            await setCachedAIInsights(repoPath, 'repository-evolution', insights);
            return { ...cached, aiInsights: insights };
          }
        } catch (error) {
          // Log error but don't fail the entire request if AI insights fail
          console.warn('Failed to generate AI insights for repository evolution:', error);
        }
      }
      return cached;
    }
  }
  const git = createGit(repoPath);

  try {
    const isRepo = await git.checkIsRepo();
    if (!isRepo) {
      throw new Error('Not a git repository');
    }

    // Get all commits with dates and numstat
    const numstatArgs = ['log', '--all', '--numstat', '--pretty=format:%H|%ad|%s', '--date=iso'];
    if (sinceArg) {
      numstatArgs.push(sinceArg);
    }
    const numstatRaw = await git.raw(numstatArgs);

    // Get tags/releases
    // First get all tags
    const tagsList = await git.tags();
    const tags: ReleaseInfo[] = [];

    // Read the commits of all tags in one call. Without tags, git would show HEAD instead.
    if (tagsList.all.length > 0) {
      const taggedCommitsRaw = await git.raw([
        'log',
        '--no-walk',
        '--tags',
        '--decorate=full',
        '--decorate-refs=refs/tags/*',
        '--pretty=format:%H%x00%ad%x00%D%x00%s',
        '--date=iso',
        ...(sinceArg ? [sinceArg] : []),
      ]);
      const taggedCommits = new Map<string, Omit<ReleaseInfo, 'tag'>>();
      for (const line of taggedCommitsRaw.split('\n')) {
        const [commitHash, dateStr, refs, message] = line.split('\0');
        const date = new Date(dateStr);
        if (!refs || isNaN(date.getTime())) continue;
        const release = { date: date.toISOString(), commitHash, message: message || undefined };
        // Refs look like "tag: refs/tags/v1.0.0, tag: refs/tags/latest"
        for (const ref of refs.split(', ')) {
          taggedCommits.set(ref.replace(/^tag: refs\/tags\//, ''), release);
        }
      }
      for (const tag of tagsList.all) {
        const release = taggedCommits.get(tag);
        if (release) tags.push({ tag, ...release });
      }
    }

    // Parse commits and calculate metrics
    const commitFrequencyMap = new Map<string, number>();
    const growthCurveMap = new Map<string, { loc: number; files: Set<string> }>();
    const churnMetricsMap = new Map<string, { additions: number; deletions: number }>();
    const changeBursts: ChangeBurst[] = [];
    const releases: ReleaseInfo[] = tags; // Tags are already parsed above

    let currentLoc = 0;
    const allFiles = new Set<string>();
    const lines = numstatRaw.split('\n');
    let currentDate = '';
    let currentCommitHash = '';
    let currentCommitMessage = '';
    let currentCommitAdditions = 0;
    let currentCommitDeletions = 0;
    let currentCommitFiles = new Set<string>();

    // Parse commits
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      // Check if this is a commit header line (hash|date|message)
      const commitMatch = line.match(/^([a-f0-9]{40})\|(.+?)\|(.+)$/);
      if (commitMatch) {
        // Process previous commit if exists
        if (currentDate && currentCommitHash) {
          const dateKey = currentDate.split('T')[0];

          // Update commit frequency
          commitFrequencyMap.set(dateKey, (commitFrequencyMap.get(dateKey) || 0) + 1);

          // Update growth curve
          if (!growthCurveMap.has(dateKey)) {
            growthCurveMap.set(dateKey, { loc: currentLoc, files: new Set(allFiles) });
          }
          const growth = growthCurveMap.get(dateKey)!;
          growth.loc = currentLoc;
          currentCommitFiles.forEach((f) => {
            allFiles.add(f);
            growth.files.add(f);
          });

          // Update churn metrics
          if (!churnMetricsMap.has(dateKey)) {
            churnMetricsMap.set(dateKey, { additions: 0, deletions: 0 });
          }
          const churn = churnMetricsMap.get(dateKey)!;
          churn.additions += currentCommitAdditions;
          churn.deletions += currentCommitDeletions;

          // Detect change bursts (commits with significant changes)
          const totalChange = currentCommitAdditions + currentCommitDeletions;
          const netChange = currentCommitAdditions - currentCommitDeletions;
          if (totalChange > 100) {
            // Threshold for burst
            const isRefactor = Math.abs(netChange) < totalChange * 0.1; // Less than 10% net change
            changeBursts.push({
              date: currentDate,
              commits: 1,
              linesAdded: currentCommitAdditions,
              linesRemoved: currentCommitDeletions,
              netChange,
              isRefactor,
            });
          }
        }

        // Start new commit
        currentCommitHash = commitMatch[1];
        const dateStr = commitMatch[2];
        currentCommitMessage = commitMatch[3];
        currentCommitAdditions = 0;
        currentCommitDeletions = 0;
        currentCommitFiles = new Set<string>();

        try {
          const date = new Date(dateStr);
          if (!isNaN(date.getTime())) {
            currentDate = date.toISOString();
          }
        } catch {
          // Skip invalid dates
        }
        continue;
      }

      // Check if this is a numstat line (added\tdeleted\tfile)
      if (currentDate && line.includes('\t')) {
        const parts = line.split('\t');
        if (parts.length >= 3) {
          const addedStr = parts[0];
          const deletedStr = parts[1];
          const filePath = parts.slice(2).join('\t');
          const added = addedStr === '-' ? 0 : parseInt(addedStr, 10) || 0;
          const deleted = deletedStr === '-' ? 0 : parseInt(deletedStr, 10) || 0;

          currentCommitAdditions += added;
          currentCommitDeletions += deleted;
          currentLoc += added - deleted;
          if (filePath) {
            currentCommitFiles.add(filePath);
          }
        }
      }
    }

    // Process last commit
    if (currentDate && currentCommitHash) {
      const dateKey = currentDate.split('T')[0];
      commitFrequencyMap.set(dateKey, (commitFrequencyMap.get(dateKey) || 0) + 1);

      if (!growthCurveMap.has(dateKey)) {
        growthCurveMap.set(dateKey, { loc: currentLoc, files: new Set(allFiles) });
      }
      const growth = growthCurveMap.get(dateKey)!;
      growth.loc = currentLoc;
      currentCommitFiles.forEach((f) => {
        allFiles.add(f);
        growth.files.add(f);
      });

      if (!churnMetricsMap.has(dateKey)) {
        churnMetricsMap.set(dateKey, { additions: 0, deletions: 0 });
      }
      const churn = churnMetricsMap.get(dateKey)!;
      churn.additions += currentCommitAdditions;
      churn.deletions += currentCommitDeletions;
    }

    // Convert maps to arrays and sort
    const commitFrequency: CommitFrequency[] = Array.from(commitFrequencyMap.entries())
      .map(([date, commits]) => ({ date, commits }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const growthCurve: GrowthCurve[] = Array.from(growthCurveMap.entries())
      .map(([date, data]) => ({ date, loc: Math.max(0, data.loc), files: data.files.size }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const churnMetrics: ChurnMetrics[] = Array.from(churnMetricsMap.entries())
      .map(([date, data]) => {
        const total = data.additions + data.deletions;
        const max = Math.max(data.additions, data.deletions);
        const churnRatio = max > 0 ? total / max : 0;
        return {
          date,
          additions: data.additions,
          deletions: data.deletions,
          netChange: data.additions - data.deletions,
          churnRatio,
        };
      })
      .sort((a, b) => a.date.localeCompare(b.date));

    // Calculate summary metrics
    const totalCommits = commitFrequency.reduce((sum, c) => sum + c.commits, 0);
    const totalDays = commitFrequency.length;
    const averageCommitsPerDay = totalDays > 0 ? totalCommits / totalDays : 0;
    const averageChurnRatio =
      churnMetrics.length > 0
        ? churnMetrics.reduce((sum, c) => sum + c.churnRatio, 0) / churnMetrics.length
        : 0;
    const refactorCount = changeBursts.filter((b) => b.isRefactor).length;

    const result: RepositoryEvolution = {
      commitFrequency,
      releases: releases.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
      growthCurve,
      changeBursts: changeBursts.sort(
        (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
      ),
      churnMetrics,
      totalCommits,
      totalReleases: releases.length,
      averageCommitsPerDay,
      averageChurnRatio,
      refactorCount,
      analysisWindowMonths: normalizedSinceMonths,
    };

    // Generate AI insights if requested
    if (includeAIInsights) {
      try {
        const ollamaSettings = await getOllamaSettings();
        if (ollamaSettings.enabled) {
          // Check for cached AI insights first
          const cachedInsights = await getCachedAIInsights(repoPath, 'repository-evolution');
          if (cachedInsights) {
            result.aiInsights = cachedInsights;
          } else {
            // Generate new insights if not cached
            const insights = await generateInsights('repository-evolution', result, ollamaSettings);
            result.aiInsights = insights;
            // Cache the insights
            await setCachedAIInsights(repoPath, 'repository-evolution', insights);
          }
        }
      } catch (error) {
        // Log error but don't fail the entire request if AI insights fail
        console.warn('Failed to generate AI insights for repository evolution:', error);
      }
    }

    // Cache the result (without AI insights to avoid caching them)
    if (allowCache) {
      const resultToCache = { ...result };
      delete resultToCache.aiInsights;
      await setCachedRepositoryEvolution(repoPath, resultToCache);
    }

    return result;
  } catch (error) {
    console.error('Repository evolution error:', error);
    throw error;
  }
}

export async function getCrossRepoRepositoryEvolution(
  projectId: string,
  useCache: boolean = true,
  sinceMonths: number = 12
): Promise<CrossRepoRepositoryEvolution> {
  console.log(`Calculating cross-repo repository evolution for project ${projectId}`);

  // Get all repositories for this project
  const repositories = await getRepositories(projectId);

  if (repositories.length === 0) {
    return {
      repositories: [],
      synchronization: [],
      totalRepos: 0,
      repoNames: [],
    };
  }

  // Calculate evolution for each repository
  const repoEvolutions = await Promise.all(
    repositories.map(async (repo) => {
      try {
        const evolution = await getRepositoryEvolution(repo.path, useCache, undefined, sinceMonths);
        return {
          repoName: repo.name,
          repoPath: repo.path,
          evolution,
        };
      } catch (error) {
        console.error(`Failed to calculate evolution for ${repo.path}:`, error);
        return null;
      }
    })
  );

  const validEvolutions = repoEvolutions.filter((e): e is NonNullable<typeof e> => e !== null);

  // Calculate synchronization (which repos evolve in parallel)
  // Group commits by date across all repos
  const syncMap = new Map<string, { repos: Set<string>; commitCounts: Record<string, number> }>();

  validEvolutions.forEach(({ repoName, evolution }) => {
    evolution.commitFrequency.forEach(({ date, commits }) => {
      if (!syncMap.has(date)) {
        syncMap.set(date, { repos: new Set(), commitCounts: {} });
      }
      const sync = syncMap.get(date)!;
      sync.repos.add(repoName);
      sync.commitCounts[repoName] = (sync.commitCounts[repoName] || 0) + commits;
    });
  });

  // Convert to array and filter for dates with multiple repos
  const synchronization = Array.from(syncMap.entries())
    .filter(([_, data]) => data.repos.size > 1) // Only dates with multiple repos
    .map(([date, data]) => ({
      date,
      repos: Array.from(data.repos),
      commitCounts: data.commitCounts,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  return {
    repositories: validEvolutions,
    synchronization,
    totalRepos: validEvolutions.length,
    repoNames: validEvolutions.map((r) => r.repoName),
  };
}
