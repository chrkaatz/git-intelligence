import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDeveloperAnalytics } from '../developerAnalytics';
import { getRepositoryEvolution } from '../repositoryEvolution';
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

    const { releases } = await getRepositoryEvolution(repo, false, undefined, 0);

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

    const { releases } = await getRepositoryEvolution(repo, false, undefined, 6);

    expect(releases.map((release) => release.tag)).toEqual(['v2.0.0']);
  });

  it('should have no releases when there are no tags', async () => {
    commit(1, 'only');

    const { releases } = await getRepositoryEvolution(repo, false, undefined, 0);

    expect(releases).toEqual([]);
  });
});
