import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BRANCH, listBranches, runWithBranch } from '../branch';
import { getBusFactorAndOwnership } from '../busFactor';
import { createGit } from '../client';
import { getCodebaseHealth } from '../codebaseHealth';
import { getDeveloperAnalytics } from '../developerAnalytics';
import { getReadinessDiagnostics } from '../readinessDiagnostics';
import { getRepositoryEvolution } from '../repositoryEvolution';
import { getRiskAnalytics } from '../riskAnalytics';
import { getSocialNetworkAnalysis } from '../socialNetwork';
import { getStats } from '../stats';
import { getTechnicalDebtIndicators } from '../technicalDebt';

// These tests run real git
vi.mock('../../db');

describe('branches of a real repository', () => {
  let repo: string;

  const git = (args: string[], date = '2024-01-01T12:00:00Z') =>
    execFileSync('git', args, {
      cwd: repo,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: os.devNull,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_NAME: 'Ada',
        GIT_COMMITTER_EMAIL: 'ada@example.com',
        GIT_COMMITTER_DATE: date,
      },
    }).trim();

  const commitAs = (name: string, file: string, day: string, content = 'line\n'.repeat(5)) => {
    fs.writeFileSync(path.join(repo, file), content);
    git(['add', '.']);
    git(
      ['commit', '-q', '-m', 'wip fix', `--author=${name} <${name}@example.com>`],
      `${day}T12:00:00Z`
    );
  };
  const list = () => listBranches(createGit(repo));
  const on = <T>(branch: string, analyze: (repo: string, useCache: boolean) => Promise<T>) =>
    runWithBranch(branch, () => analyze(repo, false));

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'git-intelligence-'));
    git(['init', '-q', '-b', 'main']);
    commitAs('ada', 'main.txt', '2024-01-01');
    commitAs('ada', 'yarn.lock', '2024-01-02');
  });

  afterEach(() => {
    fs.rmSync(repo, { recursive: true, force: true });
  });

  describe('listBranches', () => {
    it('should prefer the default branch of origin', async () => {
      git(['update-ref', 'refs/remotes/origin/trunk', 'HEAD']);
      git(['update-ref', 'refs/remotes/upstream/main', 'HEAD']);
      expect((await list()).defaultBranch).toBe('main');

      git(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk']);
      expect(await list()).toEqual({
        branches: ['main', 'trunk', 'upstream/main'],
        defaultBranch: 'trunk',
      });
    });

    it('should fall back to what is checked out', async () => {
      git(['branch', '-m', 'work/one']);
      expect(await list()).toEqual({ branches: ['work/one'], defaultBranch: 'work/one' });
    });

    it('should work without any commits', async () => {
      git(['checkout', '-q', '--detach']);
      git(['branch', '-D', 'main']);
      expect(await list()).toEqual({ branches: [], defaultBranch: null });
      expect((await on(DEFAULT_BRANCH, getStats)).summary.totalCommits).toBe(2);
    });
  });

  it('should use the newer one of a local branch and that of origin', async () => {
    const count = async () => (await on('main', getStats)).summary.totalCommits;
    git(['update-ref', 'refs/remotes/origin/main', 'HEAD~1']);
    expect(await count()).toBe(2);

    git(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    git(['reset', '-q', '--hard', 'HEAD~1']);
    expect(await count()).toBe(2);
  });

  it('should refuse a branch that does not exist, whatever its name is', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const name of ['feature', '--output=stolen', 'HEAD']) {
      await expect(on(name, getStats)).rejects.toThrow(`Branch "${name}" not found`);
    }
    expect(fs.readdirSync(repo)).not.toContain('stolen');
  });

  it('should only analyze the commits, files and releases of the branch', async () => {
    git(['tag', 'v1']);
    git(['checkout', '-q', '-b', 'feature']);
    commitAs('bob', 'feature.js', '2024-01-03');
    commitAs('bob', 'go.sum', '2024-01-04');
    commitAs('bob', 'big.png', '2024-01-05', 'x'.repeat(2 * 1024 * 1024));
    for (const lines of [600, 1200])
      commitAs('bob', 'feature.js', '2024-01-06', 'line\n'.repeat(lines));
    git(['tag', 'v2']);

    // "feature" is checked out, so everything about "main" has to come from the branch
    const analyze = async (branch: string) => {
      const stats = await on(branch, getStats);
      const developers = await on(branch, getDeveloperAnalytics);
      const evolution = await on(branch, getRepositoryEvolution);
      const health = await on(branch, getCodebaseHealth);
      const social = await on(branch, getSocialNetworkAnalysis);
      const risk = await on(branch, getRiskAnalytics);
      const busFactor = await on(branch, getBusFactorAndOwnership);
      const readiness = await on(branch, getReadinessDiagnostics);
      const debt = await on(branch, getTechnicalDebtIndicators);
      return {
        summary: stats.summary,
        extensions: Object.keys(stats.extensions).sort(),
        developers: developers.authors.map((author) => author.name).sort(),
        evolution: evolution.totalCommits,
        releases: evolution.releases.map((release) => release.tag).sort(),
        hotspots: health.hotspots.files.map(({ file }) => file).sort(),
        network: social.collaborationGraph.nodes.map((node) => node.author).sort(),
        hasFeature: [risk, busFactor].map((result) =>
          JSON.stringify(result).includes('feature.js')
        ),
        readiness: readiness.contributorsAllTime.length,
        wip: debt.wipCommits.length,
        lockfiles: debt.dependencyDrift.lockfiles,
        largeFiles: debt.largeBinaryFiles.map(({ file, sizeMB }) => [file, sizeMB]),
      };
    };

    const main = {
      summary: { totalCommits: 2, totalAuthors: 1, totalFiles: 2 },
      extensions: ['lock', 'txt'],
      developers: ['ada'],
      evolution: 2,
      releases: ['v1'],
      hotspots: ['main.txt'],
      network: ['ada'],
      hasFeature: [false, false],
      readiness: 1,
      wip: 2,
      lockfiles: ['yarn.lock'],
      largeFiles: [],
    };
    expect(await analyze('main')).toMatchObject(main);
    expect(await analyze(DEFAULT_BRANCH)).toMatchObject(main);
    expect(await analyze('feature')).toMatchObject({
      summary: { totalCommits: 7, totalAuthors: 2, totalFiles: 5 },
      developers: ['ada', 'bob'],
      evolution: 7,
      releases: ['v1', 'v2'],
      network: ['ada', 'bob'],
      readiness: 2,
      wip: 7,
      hasFeature: [true, true],
      lockfiles: ['go.sum', 'yarn.lock'],
      largeFiles: [['big.png', 2]],
    });
    // Without a branch, nothing changes
    expect((await getStats(repo, false)).summary.totalCommits).toBe(7);
  });
});
