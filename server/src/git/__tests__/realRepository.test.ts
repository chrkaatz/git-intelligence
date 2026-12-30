import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDeveloperAnalytics } from '../developerAnalytics';
import { getBusFactorAndOwnership } from '../busFactor';
import { getCodebaseHealth } from '../codebaseHealth';
import { runWithDateRange } from '../dateRange';
import { getReadinessDiagnostics } from '../readinessDiagnostics';
import { getRepositoryEvolution } from '../repositoryEvolution';
import { getRiskAnalytics } from '../riskAnalytics';
import { getSocialNetworkAnalysis } from '../socialNetwork';
import { getTechnicalDebtIndicators } from '../technicalDebt';
import { getStats } from '../stats';

// These tests run real git, so that they see its exact output format.
vi.mock('../../db');

describe('analysis of a real repository', () => {
  let repo: string;

  const git = (args: string[], date = '2024-01-01T12:00:00+0000') =>
    execFileSync('git', args, {
      cwd: repo,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: os.devNull,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 'Ada',
        GIT_AUTHOR_EMAIL: 'ada@example.com',
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_NAME: 'Ada',
        GIT_COMMITTER_EMAIL: 'ada@example.com',
        GIT_COMMITTER_DATE: date,
      },
    }).trim();

  const commit = (lines: number, message: string, date?: string) => {
    fs.writeFileSync(path.join(repo, 'file.txt'), 'line\n'.repeat(lines));
    git(['add', '.']);
    git(['commit', '-q', '-m', message], date);
    return git(['rev-parse', 'HEAD']);
  };

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'git-intelligence-'));
    git(['init', '-q']);
  });

  afterEach(() => {
    fs.rmSync(repo, { recursive: true, force: true });
  });

  it('should build the LOC history from every day with commits', async () => {
    commit(10, 'first', '2024-01-01T12:00:00+0000');
    commit(30, 'second', '2024-01-02T12:00:00+0000');
    commit(25, 'third', '2024-01-02T13:00:00+0000');
    commit(5, 'fourth', '2024-01-04T12:00:00+0000');

    const { locHistory } = await getStats(repo, false);

    expect(locHistory).toEqual([
      { date: '2024-01-01', loc: 10 },
      { date: '2024-01-02', loc: 25 },
      { date: '2024-01-04', loc: 5 },
    ]);
  });

  it("should count activity at the author's local time", async () => {
    // Monday in UTC, but already Tuesday, a new month and a new year for the author
    commit(1, 'first', '2024-12-31T00:30:00+1400');
    commit(2, 'second', '2025-01-01T00:30:00+1400');

    const { activity } = await getStats(repo, false);
    expect(activity.hourOfDay[0]).toBe(2);
    expect(activity.dayOfWeek).toMatchObject({ 1: 0, 2: 1, 3: 1 });
    expect(activity.monthOfYear).toMatchObject({ 0: 1, 11: 1 });
    expect(activity.year).toEqual({ 2024: 1, 2025: 1 });

    const { authors } = await getDeveloperAnalytics(repo, false);
    expect(authors[0].activeTimeWindows).toEqual({
      hourOfDay: { 0: 2 },
      dayOfWeek: { 2: 1, 3: 1 },
    });
  });

  it('should show the growth from the oldest to the newest commit', async () => {
    commit(10, 'first', '2024-01-01T12:00:00+0000');
    commit(200, 'second', '2024-01-02T12:00:00+0000');

    const { growthCurve, changeBursts } = await getRepositoryEvolution(repo, false);

    expect(growthCurve).toEqual([
      { date: '2024-01-01', loc: 10, files: 1 },
      { date: '2024-01-02', loc: 200, files: 1 },
    ]);
    expect(changeBursts.map((burst) => burst.linesAdded)).toEqual([190]);
  });

  describe('churn', () => {
    const commitAs = (name: string, email: string, lines: number, date: string) => {
      fs.writeFileSync(path.join(repo, 'file.txt'), 'line\n'.repeat(lines));
      git(['add', '.']);
      git(['commit', '-q', '-m', 'change', `--author=${name} <${email}>`], date);
    };
    const getChurn = async () => {
      const { authors } = await getDeveloperAnalytics(repo, false);
      return Object.fromEntries(authors.map((a) => [a.name, [a.churn, a.churnRatio]]));
    };

    it("should count changes to another author's new file, but not to an older one", async () => {
      commitAs('Ada', 'ada@example.com', 10, '2024-01-01T12:00:00Z');
      commitAs('Ada', 'ada@example.com', 15, '2024-01-05T12:00:00Z');
      commitAs('Bob', 'bob@example.com', 35, '2024-01-20T12:00:00Z');
      commitAs('Bob', 'bob@example.com', 95, '2024-03-01T12:00:00Z');

      expect(await getChurn()).toEqual({ Ada: [0, '0.0'], Bob: [20, '25.0'] });
    });

    it('should know the creator of a file from before the date range', async () => {
      commitAs('Ada', 'ada@example.com', 10, '2024-01-20T12:00:00Z');
      commitAs('Bob', 'bob@example.com', 15, '2024-02-05T12:00:00Z');
      commitAs('Cy', 'cy@example.com', 18, '2024-02-10T12:00:00Z');

      const churn = await runWithDateRange({ since: '2024-02-01' }, getChurn);
      expect(churn).toEqual({ Bob: [5, '100.0'], Cy: [3, '100.0'] });
    });

    it('should treat merged addresses as one author', async () => {
      commitAs('Ada Lovelace', 'ada@example.com', 10, '2024-01-01T12:00:00Z');
      commitAs('Ada Lovelace', 'ada@example.org', 20, '2024-01-02T12:00:00Z');
      expect(await getChurn()).toEqual({ 'Ada Lovelace': [0, '0.0'] });
    });
  });

  describe('in a date range', () => {
    const may = { since: '2024-05-01', until: '2024-05-31' };
    const commitAs = (name: string, lines: number, date: string, file = 'file.txt') => {
      fs.writeFileSync(path.join(repo, file), 'line\n'.repeat(lines));
      git(['add', '.']);
      git(['commit', '-q', '-m', 'wip', `--author=${name} <${name}@example.com>`], date);
    };
    const inMay = <T>(analyze: (repo: string, useCache: boolean) => Promise<T>) =>
      runWithDateRange(may, () => analyze(repo, false));

    beforeEach(() => {
      // The server's timezone decides where a day starts
      const at = (date: string) => new Date(date).toISOString();
      commitAs('ada', 5, at('2020-01-01T12:00:00'), 'old.txt');
      commitAs('ada', 10, at('2024-04-30T23:59:58'));
      commitAs('ada', 20, at('2024-05-01T00:00:01'));
      commitAs('bob', 30, at('2024-05-31T23:59:58'));
      commitAs('eve', 40, at('2024-06-01T00:00:01'));
    });

    it('should only count the commits of the range', async () => {
      const stats = await inMay(getStats);
      expect(stats.summary.totalCommits).toBe(2);
      expect(stats.authors.map((author) => author.name).sort()).toEqual(['ada', 'bob']);

      const developers = await inMay(getDeveloperAnalytics);
      expect(developers.authors.map((author) => author.linesAdded)).toEqual([10, 10]);

      const evolution = await inMay(getRepositoryEvolution);
      expect(evolution.totalCommits).toBe(2);

      const health = await inMay(getCodebaseHealth);
      expect(health.hotspots.files).toMatchObject([{ file: 'file.txt', commits: 2 }]);

      const social = await inMay(getSocialNetworkAnalysis);
      expect(social.collaborationGraph.nodes.map((node) => node.author).sort()).toEqual([
        'ada',
        'bob',
      ]);

      const debt = await inMay(getTechnicalDebtIndicators);
      expect(debt.wipCommits).toHaveLength(2);

      const readiness = await inMay(getReadinessDiagnostics);
      expect(readiness.contributorsAllTime).toHaveLength(2);
      expect(readiness.topChurnFiles).toMatchObject([{ path: 'file.txt', touches: 2 }]);
      expect(readiness.windows.churnSince).toBe('2024-05-01 to 2024-05-31');
    });

    it('should use the earlier commits for ages, totals and new contributors', async () => {
      const { locHistory } = await inMay(getStats);
      expect(locHistory.map(({ loc }) => loc)).toEqual(expect.arrayContaining([35]));
      expect(locHistory.every(({ loc }) => loc >= 15 && loc <= 35)).toBe(true);

      const { growthCurve } = await inMay(getRepositoryEvolution);
      expect(growthCurve.at(-1)?.loc).toBe(35);

      const { longitudinalPatterns } = await inMay(getDeveloperAnalytics);
      expect(longitudinalPatterns?.onboardingCurve.flatMap((month) => month.authorNames)).toEqual([
        'bob',
      ]);

      const { stability } = await inMay(getCodebaseHealth);
      expect(stability.files).toMatchObject([{ file: 'file.txt', ageDays: 31 }]);

      const { orphanedCode } = await inMay(getSocialNetworkAnalysis);
      expect(orphanedCode.map(({ file }) => file)).toEqual(['old.txt']);
    });

    it('should work without any commits in the range', async () => {
      const analyses = [
        getStats,
        getDeveloperAnalytics,
        getRepositoryEvolution,
        getCodebaseHealth,
        getBusFactorAndOwnership,
        getSocialNetworkAnalysis,
        getRiskAnalytics,
        getTechnicalDebtIndicators,
        getReadinessDiagnostics,
      ] as ((repo: string, useCache: boolean) => Promise<unknown>)[];
      const range = { since: '2022-01-01', until: '2022-12-31' };
      const results = await runWithDateRange(range, () =>
        Promise.all(analyses.map((analyze) => analyze(repo, false)))
      );
      JSON.stringify(results, (key, value) => {
        if (typeof value === 'number') expect(value, key).toSatisfy(Number.isFinite);
        return value;
      });
      expect(results[0]).toMatchObject({
        summary: { totalCommits: 0 },
        locHistory: [{ date: '2022-01-01', loc: 5 }],
      });
    });
  });

  describe('with a .mailmap', () => {
    const commitAs = (name: string, email: string, lines: number) => {
      fs.writeFileSync(path.join(repo, 'file.txt'), 'line\n'.repeat(lines));
      git(['add', '.']);
      git(
        ['commit', '-q', '-m', 'change', `--author=${name} <${email}>`],
        new Date().toISOString()
      );
    };
    const ada = { name: 'Ada Lovelace', email: 'ada@example.com' };

    beforeEach(() => {
      commitAs('Ada Lovelace', 'ada@example.com', 10);
      commitAs('countess', 'home@example.org', 20);
      commitAs('Bob', 'bob@example.com', 30);
      // Not committed, as it also has to work then
      fs.writeFileSync(
        path.join(repo, '.mailmap'),
        'Ada Lovelace <ada@example.com> countess <home@example.org>\n'
      );
    });

    it('should count the addresses of a person as one contributor', async () => {
      const stats = await getStats(repo, false);
      expect(stats.summary.totalAuthors).toBe(2);
      expect(stats.authors[0]).toMatchObject({ ...ada, commits: 2 });

      const developers = await getDeveloperAnalytics(repo, false);
      expect(developers.authors).toHaveLength(2);
      expect(developers.authors[0]).toMatchObject({ ...ada, commits: 2, linesAdded: 20 });

      const social = await getSocialNetworkAnalysis(repo, false);
      expect(social.collaborationGraph.nodes.map((node) => node.authorEmail).sort()).toEqual([
        'ada@example.com',
        'bob@example.com',
      ]);

      const readiness = await getReadinessDiagnostics(repo, false);
      expect(JSON.stringify(readiness)).toContain('Ada Lovelace');
      expect(JSON.stringify(readiness)).not.toContain('countess');
    });

    it('should not show the replaced identity in any other analysis', async () => {
      const results = await Promise.all([
        getBusFactorAndOwnership(repo, false),
        getRiskAnalytics(repo, false),
        getTechnicalDebtIndicators(repo, false),
      ]);

      expect(JSON.stringify(results[0])).toContain('ada@example.com');
      expect(JSON.stringify(results)).not.toMatch(/countess|home@example\.org/);
    });
  });

  it('should group files by extension', async () => {
    fs.mkdirSync(path.join(repo, 'v1.2'));
    for (const file of ['v1.2/Makefile', 'LICENSE', '.gitignore', 'a.test.js', 'ü.js']) {
      fs.writeFileSync(path.join(repo, file), 'line');
    }
    commit(1, 'first');

    const { extensions } = await getStats(repo, false);

    expect(extensions).toEqual({ 'no-extension': 2, gitignore: 1, js: 2, txt: 1 });
  });

  it('should list lightweight, annotated and shared tags with their commits', async () => {
    const first = commit(1, 'Release | one', '2024-01-01T12:00:00+0000');
    git(['tag', 'v1.0.0']);
    git(['tag', 'also,v1|x']);
    const second = commit(2, 'Release two', '2024-02-01T12:00:00+0000');
    // The release date is the commit's, not the tag's
    git(['tag', '-a', 'v2.0.0', '-m', 'Tag message'], '2024-03-01T12:00:00+0000');
    commit(3, 'Not released', '2024-04-01T12:00:00+0000');

    const { releases } = await getRepositoryEvolution(repo, false);

    const one = { date: '2024-01-01T12:00:00.000Z', commitHash: first, message: 'Release | one' };
    const two = { date: '2024-02-01T12:00:00.000Z', commitHash: second, message: 'Release two' };
    expect(releases).toHaveLength(3);
    expect(releases).toEqual(
      expect.arrayContaining([
        { tag: 'v1.0.0', ...one },
        { tag: 'also,v1|x', ...one },
        { tag: 'v2.0.0', ...two },
      ])
    );
  });

  it('should leave out tags from before the time window', async () => {
    commit(1, 'old', '2020-01-01T12:00:00+0000');
    git(['tag', 'v1.0.0']);
    commit(2, 'recent', new Date().toISOString());
    git(['tag', 'v2.0.0']);

    const { releases } = await runWithDateRange({ since: '2021-01-01' }, () =>
      getRepositoryEvolution(repo, false)
    );

    expect(releases.map((release) => release.tag)).toEqual(['v2.0.0']);
  });

  it('should have no releases when there are no tags', async () => {
    commit(1, 'only');

    const { releases } = await getRepositoryEvolution(repo, false);

    expect(releases).toEqual([]);
  });
});
