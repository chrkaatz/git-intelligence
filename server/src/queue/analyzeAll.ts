import { getDb } from '../db/database.js';
import { getProject, getRepositories, getRepository } from '../db.js';
import { DEFAULT_BRANCH, runWithBranch } from '../git/branch.js';
import { type DateRange, runWithDateRange } from '../git/dateRange.js';
import {
  getStats,
  getDeveloperAnalytics,
  getCodebaseHealth,
  getRepositoryEvolution,
  getBusFactorAndOwnership,
  getSocialNetworkAnalysis,
  getRiskAnalytics,
  getReadinessDiagnostics,
  getCrossRepoDeveloperAnalytics,
  getCrossRepoCodebaseHealth,
  getCrossRepoRepositoryEvolution,
  getCrossRepoBusFactorAndOwnership,
  getCrossRepoSocialNetworkAnalysis,
  getCrossRepoRiskAnalytics,
  getCrossRepoTechnicalDebtIndicators,
  getCrossRepoReadinessDiagnostics,
} from '../git/index.js';
import { classifyAnalysisStepError } from '../routes/analysisErrors.js';
import { runWithTimeout } from '../routes/runWithTimeout.js';
import type { AnalyzeAllJob } from '../db/types.js';
import { jobQueue } from './jobQueue.js';

const JOB_TYPE = 'analyze-all';
const STEP_TIMEOUT_MS = 180000; // 3 minutes per step
// An analysis that crashes the server must not do so again on every start
const MAX_ATTEMPTS = 3;

type Step = [name: string, fn: (id: string) => Promise<unknown>];

// By repository path
const REPOSITORY_STEPS: Step[] = [
  ['Statistics', (path) => getStats(path)],
  ['Developer Analytics', (path) => getDeveloperAnalytics(path)],
  ['Codebase Health', (path) => getCodebaseHealth(path)],
  ['Repository Evolution', (path) => getRepositoryEvolution(path)],
  ['Bus Factor & Ownership', (path) => getBusFactorAndOwnership(path)],
  ['Social Network Analysis', (path) => getSocialNetworkAnalysis(path)],
  ['Risk Analytics', (path) => getRiskAnalytics(path)],
  ['Readiness diagnostics', (path) => getReadinessDiagnostics(path)],
];

// By project ID
const PROJECT_STEPS: Step[] = [
  ['Cross-Repo Developer Analytics', (id) => getCrossRepoDeveloperAnalytics(id)],
  ['Cross-Repo Codebase Health', (id) => getCrossRepoCodebaseHealth(id)],
  ['Cross-Repo Repository Evolution', (id) => getCrossRepoRepositoryEvolution(id)],
  ['Cross-Repo Bus Factor & Ownership', (id) => getCrossRepoBusFactorAndOwnership(id)],
  ['Cross-Repo Social Network Analysis', (id) => getCrossRepoSocialNetworkAnalysis(id)],
  ['Cross-Repo Risk Analytics', (id) => getCrossRepoRiskAnalytics(id)],
  ['Cross-Repo Technical Debt', (id) => getCrossRepoTechnicalDebtIndicators(id)],
  ['Cross-Repo Readiness diagnostics', (id) => getCrossRepoReadinessDiagnostics(id)],
];

/**
 * Starts all analyses of a repository or of a project. The job is saved until it is finished,
 * so that resumeAnalyzeAllJobs can start it again after a restart.
 */
export async function startAnalyzeAll(
  target: { repoId: string } | { projectId: string },
  range: DateRange,
  branch?: string
): Promise<string> {
  const id = jobQueue.createJob(JOB_TYPE, target);
  const job: AnalyzeAllJob = { id, ...target, range, branch, attempts: 0 };
  const database = await getDb();
  database.update((draft) => {
    // Not in one statement, as lowdb loses changes to the value of ??=
    draft.analyzeAllJobs ??= {};
    draft.analyzeAllJobs[id] = job;
  });
  void runJob(job);
  return id;
}

/**
 * Continues the jobs that the last server did not finish. They keep their ID, and the results
 * they already have are cached, so that they are quickly back to where they were.
 */
export async function resumeAnalyzeAllJobs(): Promise<void> {
  const database = await getDb();
  // A plain copy, as the data in the database is read-only
  const jobs: AnalyzeAllJob[] = Object.values(
    JSON.parse(JSON.stringify(database.data.analyzeAllJobs ?? {}))
  );
  for (const job of jobs) {
    const target = job.repoId ? { repoId: job.repoId } : { projectId: job.projectId };
    console.log(`[Analyze All] Resuming job ${job.id}`);
    jobQueue.createJob(JOB_TYPE, target, undefined, job.id);
    void runJob(job);
  }
}

async function runJob(job: AnalyzeAllJob): Promise<void> {
  const database = await getDb();
  try {
    await jobQueue.waitUntilRunning(job.id);
    if (job.attempts >= MAX_ATTEMPTS) {
      throw new Error(`The server stopped ${job.attempts} times during this analysis`);
    }
    database.update((draft) => {
      const saved = draft.analyzeAllJobs?.[job.id];
      if (saved) saved.attempts++;
    });
    const result = await runWithDateRange(job.range, () =>
      runWithBranch(job.branch, () => runSteps(job))
    );
    jobQueue.completeJob(job.id, result);
  } catch (error: any) {
    jobQueue.failJob(job.id, error.message || 'Analyze all job failed');
  } finally {
    database.update((draft) => {
      delete draft.analyzeAllJobs?.[job.id];
    });
    jobQueue.jobFinished(); // Process next job in queue
  }
}

async function runSteps(job: AnalyzeAllJob) {
  const repository = job.repoId ? await getRepository(job.repoId) : null;
  const projectId = repository?.projectId ?? job.projectId;
  const project = projectId ? await getProject(projectId) : null;
  if (!project) {
    throw new Error('The repository or project was removed');
  }

  const repositories = repository ? [repository] : await getRepositories(project.id);
  // The other repositories don't have a branch of this one
  const projectSteps = job.branch && job.branch !== DEFAULT_BRANCH ? [] : PROJECT_STEPS;
  const steps = [
    ...repositories.flatMap((repo, index) =>
      REPOSITORY_STEPS.map(([name, fn]) => ({
        name: repository ? name : `${repo.name}: ${name}`,
        label: repository
          ? `Running ${name}...`
          : `Analyzing ${repo.name} (${index + 1}/${repositories.length}): ${name}...`,
        run: () => fn(repo.path),
      }))
    ),
    ...projectSteps.map(([name, fn]) => ({
      name,
      label: `Running ${name}...`,
      run: () => fn(project.id),
    })),
  ];

  const completed: string[] = [];
  const failed: Record<string, string> = {};
  for (const [index, step] of steps.entries()) {
    jobQueue.updateProgress(job.id, Math.round((index / steps.length) * 100), step.label);
    try {
      await runWithTimeout(step.run, STEP_TIMEOUT_MS, `${step.name} (${project.name})`);
      completed.push(step.name);
    } catch (error) {
      failed[step.name] = classifyAnalysisStepError(error);
      console.error(`[Analyze All] ${step.name} failed:`, failed[step.name]);
    }
  }

  return {
    ...(repository
      ? { repository: { id: repository.id, name: repository.name, path: repository.path } }
      : { project: { id: project.id, name: project.name } }),
    completedCount: completed.length,
    failedCount: Object.keys(failed).length,
    totalCount: steps.length,
    completed,
    failed,
  };
}
