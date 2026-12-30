import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getProject, getRepositories, getRepository } from '../../db';
import { createTestDb } from '../../db/__tests__/helpers';
import { getDb } from '../../db/database';
import * as analyses from '../../git';
import { getBranch } from '../../git/branch';
import { getDateRange } from '../../git/dateRange';
import { resumeAnalyzeAllJobs, startAnalyzeAll } from '../analyzeAll';
import { jobQueue } from '../jobQueue';

vi.mock('../../db');
vi.mock('../../db/database');
vi.mock('../../git');

describe('analyzeAll', () => {
  const range = { since: '2024-01-01' };
  const repository = { id: 'r1', projectId: 'p1', name: 'Repo', path: '/repo' };
  let database: Awaited<ReturnType<typeof getDb>>;
  const savedJobs = () => database.data.analyzeAllJobs ?? {};
  const saveJob = (job: object) =>
    database.update((draft) => {
      draft.analyzeAllJobs = { old: { id: 'old', range, attempts: 1, ...job } };
    });

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    database = createTestDb() as typeof database;
    vi.mocked(getDb).mockResolvedValue(database);
    vi.mocked(getProject).mockResolvedValue({ id: 'p1', name: 'Project' } as any);
    vi.mocked(getRepository).mockResolvedValue(repository as any);
    vi.mocked(getRepositories).mockResolvedValue([repository, repository] as any);
  });

  it('should save the job until it is finished', async () => {
    let finish = () => {};
    vi.mocked(analyses.getStats).mockReturnValue(
      new Promise((resolve) => {
        finish = () => resolve({} as any);
      })
    );
    vi.mocked(analyses.getRiskAnalytics).mockRejectedValue(new Error('broken'));

    const id = await startAnalyzeAll({ repoId: 'r1' }, range);
    await vi.waitFor(() => expect(analyses.getStats).toHaveBeenCalled());
    expect(savedJobs()[id]).toEqual({ id, repoId: 'r1', range, attempts: 1 });

    finish();
    await vi.waitFor(() => expect(savedJobs()).toEqual({}));
    expect(jobQueue.getJob(id)).toMatchObject({
      status: 'completed',
      result: { completedCount: 15, totalCount: 16, failed: { 'Risk Analytics': 'broken' } },
    });
  });

  it('should resume a saved job with its ID and date range', async () => {
    saveJob({ projectId: 'p1' });
    const ranges: unknown[] = [];
    vi.mocked(analyses.getStats).mockImplementation(async () => {
      ranges.push(getDateRange());
      return {} as any;
    });

    await resumeAnalyzeAllJobs();
    expect(jobQueue.getActiveJobs('analyze-all')).toMatchObject([
      { jobId: 'old', data: { projectId: 'p1' } },
    ]);

    await vi.waitFor(() => expect(jobQueue.getJob('old')?.status).toBe('completed'));
    expect(ranges).toEqual([range, range]);
    expect(savedJobs()).toEqual({});
  });

  it('should only analyze the repository for one of its branches', async () => {
    const branches: unknown[] = [];
    vi.mocked(analyses.getStats).mockImplementation(async () => {
      branches.push(getBranch());
      return {} as any;
    });

    const feature = await startAnalyzeAll({ repoId: 'r1' }, {}, 'feature');
    const main = await startAnalyzeAll({ repoId: 'r1' }, {}, ':default');
    await vi.waitFor(() => expect(savedJobs()).toEqual({}));

    expect(branches).toEqual(['feature', ':default']);
    expect(jobQueue.getJob(feature)).toMatchObject({ result: { totalCount: 8 } });
    expect(jobQueue.getJob(main)).toMatchObject({ result: { totalCount: 16 } });
  });

  it('should give up on a job that stopped the server several times', async () => {
    saveJob({ projectId: 'p1', attempts: 3 });
    await resumeAnalyzeAllJobs();
    await vi.waitFor(() => expect(jobQueue.getJob('old')?.status).toBe('failed'));
    expect(analyses.getStats).not.toHaveBeenCalled();
    expect(savedJobs()).toEqual({});
  });

  it('should give up when the project was removed', async () => {
    saveJob({ projectId: 'p1' });
    vi.mocked(getProject).mockResolvedValue(null as any);
    await resumeAnalyzeAllJobs();
    await vi.waitFor(() => expect(jobQueue.getJob('old')?.status).toBe('failed'));
    expect(savedJobs()).toEqual({});
  });
});
