import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { countProblemBranches, getBranchingFacts, judgeBranches } from '../branching';
import { createGit } from '../client';
import type { BranchingStrategy } from '../types';

// These tests run real git
describe('branching', () => {
  let repo: string;
  let day: number;
  let commits: number;

  // Every commit is one day later
  const git = (...args: string[]) => {
    const date = new Date(Date.UTC(2024, 0, day, 12)).toISOString();
    return execFileSync('git', args, {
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
  };
  const commit = (message = 'change', file = `file${++commits}.txt`) => {
    day++;
    fs.appendFileSync(path.join(repo, file), `${message} ${day}\n`);
    git('add', '.');
    git('commit', '-q', '-m', message);
  };
  const branchWith = (name: string, count = 1) => {
    const current = git('branch', '--show-current');
    git('checkout', '-q', '-b', name);
    for (let i = 0; i < count; i++) commit(name);
    git('checkout', '-q', current);
  };
  const merge = (name: string, message = `Merge branch '${name}'`) =>
    git('merge', '-q', '--no-ff', '-m', message, name);

  const facts = () => getBranchingFacts(createGit(repo));
  const judge = async (strategy?: BranchingStrategy, daysLater = 0) =>
    judgeBranches(await facts(), strategy, new Date(Date.UTC(2024, 0, day + daysLater, 13)));
  const statuses = async (...args: Parameters<typeof judge>) =>
    Object.fromEntries((await judge(...args)).branches.map(({ name, status }) => [name, status]));
  const find = async (name: string) =>
    (await facts()).branches.find((branch) => branch.name === name);

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'git-intelligence-'));
    day = 0;
    commits = 0;
    git('init', '-q', '-b', 'main');
    // The dates are old enough for the automatic cleanup to remove things
    git('config', 'gc.auto', '0');
    git('config', 'maintenance.auto', 'false');
    commit();
  });

  afterEach(() => {
    fs.rmSync(repo, { recursive: true, force: true });
  });

  describe('merged branches', () => {
    it('should recognize merges, rebases and squashes', async () => {
      branchWith('merged', 2);
      branchWith('rebased', 2);
      branchWith('squashed', 3);
      branchWith('open', 2);
      merge('merged');
      git('cherry-pick', 'rebased~1', 'rebased');
      git('merge', '-q', '--squash', 'squashed');
      day++;
      git('commit', '-q', '-m', 'squashed (#1)');
      commit(); // main moves on afterwards

      expect(await find('merged')).toMatchObject({ mergedBy: 'merge', base: 'main', ahead: 0 });
      expect(await find('rebased')).toMatchObject({ mergedBy: 'rebase', ahead: 2 });
      expect(await find('squashed')).toMatchObject({ mergedBy: 'squash', ahead: 3 });
      expect(await find('open')).toMatchObject({ mergedBy: null, ahead: 2 });
      // Merging and searching must not leave anything behind
      expect(git('status', '--porcelain')).toBe('');
    });

    it('should recognize a squash in a file that has changed since', async () => {
      fs.writeFileSync(path.join(repo, 'shared.txt'), 'line\n'.repeat(30));
      commit('add', 'other.txt');
      git('checkout', '-q', '-b', 'squashed');
      commit('one', 'shared.txt');
      commit('two', 'shared.txt');
      git('checkout', '-q', 'main');
      const text = fs.readFileSync(path.join(repo, 'shared.txt'), 'utf8');
      fs.writeFileSync(path.join(repo, 'shared.txt'), `first\n${text}`);
      git('commit', '-qam', 'before');
      git('merge', '-q', '--squash', 'squashed');
      git('commit', '-q', '-m', 'squashed');
      commit('after', 'shared.txt');

      expect(await find('squashed')).toMatchObject({ mergedBy: 'squash' });
    });

    it('should not take a similar change for a squash', async () => {
      git('checkout', '-q', '-b', 'open');
      commit('mine', 'same.txt');
      commit('mine too', 'same.txt');
      git('checkout', '-q', 'main');
      fs.writeFileSync(path.join(repo, 'same.txt'), 'other\nlines\n');
      git('add', '.');
      git('commit', '-q', '-m', 'other');

      expect(await find('open')).toMatchObject({ mergedBy: null });
    });

    it('should not call a branch merged if origin or the local one has more', async () => {
      branchWith('feature');
      const hash = git('rev-parse', 'feature');
      branchWith('extra');
      git('update-ref', 'refs/remotes/origin/feature', 'extra');
      git('branch', '-q', '-D', 'extra');
      // The local branch is the newer one and gets merged, but not the commit on origin
      git('checkout', '-q', 'feature');
      commit();
      git('checkout', '-q', 'main');
      merge('feature');
      expect(await find('feature')).toMatchObject({ ahead: 0, mergedBy: null });

      git('update-ref', 'refs/remotes/origin/feature', hash);
      expect(await find('feature')).toMatchObject({ ahead: 0, mergedBy: 'merge' });
    });

    it('should include the branches that are only on origin', async () => {
      branchWith('feature');
      git('update-ref', 'refs/remotes/origin/dependabot/npm/x', 'feature');
      git('branch', '-q', '-D', 'feature');
      expect(await find('dependabot/npm/x')).toMatchObject({ isBot: true, ahead: 1 });
    });

    it('should cope with a branch that has no commit in common', async () => {
      git('checkout', '-q', '--orphan', 'other');
      git('commit', '-q', '-m', 'orphan');
      git('checkout', '-q', 'main');
      expect(await find('other')).toMatchObject({ base: null, mergedBy: null });
    });
  });

  describe('detected strategy', () => {
    const detected = async () => (await facts()).detected;

    it('should be trunk based for direct commits', async () => {
      expect(await detected()).toBe('unclear'); // Too few commits
      for (let i = 0; i < 12; i++) commit();
      expect(await detected()).toBe('trunk-based');
    });

    it('should tell trunk based and GitHub flow apart by the life of the branches', async () => {
      for (let i = 0; i < 12; i++) {
        branchWith(`short${i}`);
        merge(`short${i}`, `Merge pull request #${i} from ada/short${i}`);
      }
      expect(await facts()).toMatchObject({
        detected: 'trunk-based',
        mainLine: { direct: 1, merged: 12, medianDays: 0 },
      });

      for (let i = 0; i < 20; i++) {
        branchWith(`long${i}`, 6);
        merge(`long${i}`);
      }
      expect(await facts()).toMatchObject({
        detected: 'github-flow',
        mainLine: { medianDays: 5 },
      });
    });

    it('should count squashed pull requests, but not the merges of bots', async () => {
      for (let i = 0; i < 12; i++) commit(`Feature (#${i})`);
      branchWith('dependabot/npm/x');
      merge('dependabot/npm/x');
      expect(await facts()).toMatchObject({
        detected: 'github-flow',
        mainLine: { direct: 1, merged: 12 },
      });
    });

    it('should be unclear if it is mixed', async () => {
      for (let i = 0; i < 8; i++) commit();
      for (let i = 0; i < 5; i++) commit(`Feature (#${i})`);
      expect(await detected()).toBe('unclear');
    });

    it('should be Git flow with a develop that is in use', async () => {
      branchWith('develop');
      expect(await detected()).toBe('git-flow');
      day += 200;
      commit();
      expect(await detected()).toBe('unclear');
    });

    it('should name the release branches of Git flow, also if they are deleted', async () => {
      branchWith('develop');
      branchWith('release/1.0');
      merge('release/1.0');
      git('branch', '-q', '-D', 'release/1.0');
      expect((await facts()).reasons.join()).toContain('"release/1.0"');
    });

    it('should recognize release and environment branches', async () => {
      branchWith('release/1.0');
      expect(await detected()).toBe('unclear');
      branchWith('release/2.0');
      expect(await detected()).toBe('release-branches');
      git('branch', '-q', '-D', 'release/1.0', 'release/2.0');
      branchWith('staging');
      expect(await detected()).toBe('release-branches');
    });

    it('should work without any branch', async () => {
      git('checkout', '-q', '--detach');
      git('branch', '-q', '-D', 'main');
      expect(await judge()).toMatchObject({ strategy: 'unclear', branches: [] });
    });
  });

  describe('judgeBranches', () => {
    it('should judge by the strategy that was set', async () => {
      branchWith('develop');
      branchWith('feature');
      commit();
      const all = (develop: string, feature: string) => ({ main: 'permanent', develop, feature });

      expect(await statuses()).toEqual(all('permanent', 'active'));
      expect(await statuses(undefined, 70)).toEqual(all('permanent', 'drifting'));
      expect(await statuses(undefined, 100)).toEqual(all('permanent', 'abandoned'));
      expect(await statuses('trunk-based', 10)).toEqual(all('drifting', 'drifting'));
      expect(await statuses('trunk-based', 20)).toEqual(all('abandoned', 'abandoned'));
      expect(await judge('trunk-based')).toMatchObject({
        strategy: 'trunk-based',
        isStrategySet: true,
        detected: 'git-flow',
      });
    });

    it('should not call a branch drifting if nothing has happened elsewhere', async () => {
      branchWith('feature');
      expect(await statuses('trunk-based', 10)).toEqual({ main: 'permanent', feature: 'active' });
    });

    it('should not count bots, active and permanent branches as problems', async () => {
      branchWith('dependabot/npm/x');
      branchWith('merged');
      merge('merged');
      branchWith('new');
      expect(countProblemBranches(await judge('github-flow'))).toBe(1);
    });
  });
});
