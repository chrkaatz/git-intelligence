import type { SimpleGit } from 'simple-git';
import { type BranchTip, readBranches } from './branch.js';
import { getDateRangeArgs } from './dateRange.js';
import type {
  BranchFacts,
  BranchingAnalysis,
  BranchingFacts,
  BranchingStrategy,
  BranchState,
  MainLine,
} from './types.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export const BRANCHING_STRATEGIES = [
  'trunk-based',
  'github-flow',
  'git-flow',
  'release-branches',
] as const satisfies BranchingStrategy[];

/**
 * After how many days a branch is abandoned (without a new commit) or drifting (since its first
 * commit, while the branch it came from has moved on)
 */
const LIMITS: Record<BranchingStrategy | 'unclear', { abandoned: number; drifting: number }> = {
  'trunk-based': { abandoned: 14, drifting: 7 },
  'github-flow': { abandoned: 60, drifting: 30 },
  'git-flow': { abandoned: 90, drifting: 60 },
  'release-branches': { abandoned: 90, drifting: 60 },
  unclear: { abandoned: 60, drifting: 30 },
};

const MAIN = /^(main|master)$/;
const DEVELOP = /^(develop|development|dev)$/;
const RELEASE = /^(releases?|stable|maint|maintenance)[/-]|^v?\d+(\.\d+)*\.x$|^v?\d+\.\d+$/;
const ENVIRONMENT = /^(staging|stage|production|prod|preprod|uat|qa)$/;
const PAGES = /^gh-pages$/;
const GIT_FLOW_MERGE = /^(release|hotfix)[/-]/;
const BOT_BRANCH = /^(dependabot|renovate|snyk|imgbot|greenkeeper|pre-commit-ci)[/-]/;
const BOT_AUTHOR = /\[bot\]$/;

const MAIN_LINE_COMMITS = 300;
const MAX_MERGES = 100; // Each one needs its own git command
const MAX_COMMITS_FOR_SQUASHES = 5000;
const MIN_MAIN_LINE_COMMITS = 10;
const MIN_LIFETIMES = 5; // A few branches say nothing about the usual one

export const NO_BRANCHING: BranchingFacts = {
  detected: 'unclear',
  reasons: ['The branches could not be read'],
  defaultBranch: null,
  mainLine: { direct: 0, merged: 0, medianDays: null },
  branches: [],
  isShallow: false,
};

/**
 * Everything about the branches that only changes together with them, so that it can be cached.
 * judgeBranches adds what depends on the current date and on the strategy.
 */
export async function getBranchingFacts(git: SimpleGit): Promise<BranchingFacts> {
  const { branches: tips, defaultBranch } = await readBranches(git);
  if (!defaultBranch) {
    return { ...NO_BRANCHING, reasons: ['There are no branches'] };
  }
  const isShallow = (await git.raw(['rev-parse', '--is-shallow-repository'])).trim() === 'true';

  // What other branches are merged into. The default branch comes first, as it wins if equal.
  const bases = [
    defaultBranch,
    ...[...tips.keys()].filter(
      (name) => name !== defaultBranch && (MAIN.test(name) || DEVELOP.test(name))
    ),
  ];
  const squashes = new SquashFinder(git);
  const branches = await Promise.all(
    [...tips].map(([name, tip]) =>
      getBranchFacts(
        git,
        name,
        tip,
        name === defaultBranch ? [] : bases.filter((base) => base !== name),
        tips,
        squashes
      )
    )
  );
  const defaultHash = tips.get(defaultBranch)!.hash;
  const { mainLine, mergedNames } = await getMainLine(git, defaultHash);
  return {
    ...detectStrategy(branches, defaultBranch, mainLine, mergedNames),
    defaultBranch,
    mainLine,
    branches: branches.sort((a, b) => a.lastCommitDate.localeCompare(b.lastCommitDate)),
    isShallow,
  };
}

async function getBranchFacts(
  git: SimpleGit,
  name: string,
  tip: BranchTip,
  bases: string[],
  tips: Map<string, BranchTip>,
  squashes: SquashFinder
): Promise<BranchFacts> {
  const lastCommitDate = new Date(tip.date * 1000).toISOString();
  const facts: BranchFacts = {
    name,
    isBot: BOT_BRANCH.test(name),
    lastAuthor: tip.author,
    firstCommitDate: lastCommitDate,
    lastCommitDate,
    base: null,
    ahead: 0,
    behind: 0,
    mergedBy: null,
  };

  // The branch it came from is the one with the fewest commits that are missing there
  let mergeBase = '';
  for (const base of bases) {
    const baseHash = tips.get(base)!.hash;
    // Fails or is empty if they have no commit in common
    const commonCommit = (await git.raw(['merge-base', baseHash, tip.hash]).catch(() => '')).trim();
    if (!commonCommit) continue;
    const counts = await git.raw([
      'rev-list',
      '--left-right',
      '--count',
      `${baseHash}...${tip.hash}`,
    ]);
    const [behind, ahead] = counts.trim().split(/\s+/).map(Number);
    if (!facts.base || ahead < facts.ahead) {
      Object.assign(facts, { base, ahead, behind });
      mergeBase = commonCommit;
    }
  }
  if (!facts.base) return facts;

  const baseHash = tips.get(facts.base)!.hash;
  if (facts.ahead > 0) {
    const dates = await git.raw(['log', '--format=%aI', `${mergeBase}..${tip.hash}`]);
    const times = dates
      .split('\n')
      .map((date) => Date.parse(date))
      .filter((time) => !Number.isNaN(time));
    if (times.length > 0) {
      facts.firstCommitDate = new Date(Math.min(...times, tip.date * 1000)).toISOString();
    }
  }

  // The same branch elsewhere, on origin or here, may have commits that are nowhere else
  if (tip.otherHash) {
    const missing = await git.raw([
      'rev-list',
      '--count',
      tip.otherHash,
      '--not',
      tip.hash,
      baseHash,
    ]);
    if (Number(missing) > 0) return facts;
  }
  if (facts.ahead === 0) {
    facts.mergedBy = 'merge';
  } else if (await isRebased(git, baseHash, tip.hash)) {
    facts.mergedBy = 'rebase';
  } else if (await squashes.isSquashed(baseHash, mergeBase, tip.hash)) {
    facts.mergedBy = 'squash';
  }
  return facts;
}

/**
 * Whether every commit of the branch is also in the base, but with another hash
 */
async function isRebased(git: SimpleGit, base: string, tip: string): Promise<boolean> {
  // Merges are left out, and they may contain changes of their own
  const merges = await git.raw(['rev-list', '--count', '--merges', `${base}..${tip}`]);
  if (Number(merges) > 0) return false;
  const commits = (await git.raw(['cherry', base, tip])).split('\n').filter(Boolean);
  return commits.length > 0 && commits.every((line) => line.startsWith('-'));
}

/**
 * Finds the commit that has all changes of a branch in one. It is searched by the number of
 * changed lines in each file, and then compared line by line. Unlike a test merge, this writes
 * nothing to the repository.
 */
class SquashFinder {
  private commits = new Map<string, Promise<Map<string, { hash: string; date: number }[]>>>();

  constructor(private git: SimpleGit) {}

  async isSquashed(base: string, mergeBase: string, tip: string): Promise<boolean> {
    const range = ['--no-renames', '--no-ext-diff', mergeBase, tip];
    const key = getChangesKey(await this.git.raw(['diff', '--numstat', ...range]));
    if (!key) return false;

    if (!this.commits.has(base)) this.commits.set(base, this.readCommits(base));
    const candidates = (await this.commits.get(base)!).get(key) ?? [];
    if (candidates.length === 0) return false;

    const mergeBaseDate = Number(await this.git.raw(['log', '-1', '--format=%ct', mergeBase]));
    const changes = getChangedLines(await this.git.raw(['diff', ...range]));
    for (const { hash, date } of candidates) {
      if (date < mergeBaseDate) continue;
      const commit = await this.git.raw([
        'show',
        '--format=',
        '--no-renames',
        '--no-ext-diff',
        hash,
      ]);
      if (getChangedLines(commit) === changes) return true;
    }
    return false;
  }

  private async readCommits(base: string) {
    const log = await this.git.raw([
      'log',
      `-${MAX_COMMITS_FOR_SQUASHES}`,
      '--no-merges',
      '--no-renames',
      '--numstat',
      '--format=%x00%H %ct',
      base,
    ]);
    const commits = new Map<string, { hash: string; date: number }[]>();
    for (const entry of log.split('\0').slice(1)) {
      const [header, ...files] = entry.split('\n');
      const [hash, date] = header.split(' ');
      const key = getChangesKey(files.join('\n'));
      if (key) commits.set(key, [...(commits.get(key) ?? []), { hash, date: Number(date) }]);
    }
    return commits;
  }
}

function getChangesKey(numstat: string): string {
  return numstat.split('\n').filter(Boolean).sort().join('\n');
}

// Without the line numbers and hashes, which differ, and without the lines around the changes
function getChangedLines(diff: string): string {
  return diff
    .split('\n')
    .filter((line) => /^([+-]|diff --git |Binary files )/.test(line))
    .join('\n');
}

/**
 * How the last commits got into the default branch, without those of bots
 */
async function getMainLine(
  git: SimpleGit,
  hash: string
): Promise<{ mainLine: MainLine; mergedNames: string[] }> {
  const log = await git.raw([
    'log',
    '--first-parent',
    `-${MAIN_LINE_COMMITS}`,
    ...getDateRangeArgs(),
    '--format=%H%x00%P%x00%ct%x00%aN%x00%s',
    hash,
  ]);
  const mergedNames: string[] = [];
  const lifetimes: number[] = [];
  let direct = 0;
  let merged = 0;
  let checkedMerges = 0;

  for (const line of log.split('\n').filter(Boolean)) {
    const [commit, parents, date, author, subject] = line.split('\0');
    if (parents.includes(' ')) {
      const name = getMergedName(subject);
      if (name) mergedNames.push(name);
      // Git merges the branch into itself when it is pulled
      if ((name && BOT_BRANCH.test(name)) || isPull(subject)) continue;
      if (checkedMerges++ < MAX_MERGES) {
        const commits = (await git.raw(['log', '--format=%at%x00%aN', `${commit}^1..${commit}^2`]))
          .split('\n')
          .filter(Boolean)
          .map((entry) => entry.split('\0'));
        if (commits.length > 0) {
          if (commits.every(([, name]) => BOT_AUTHOR.test(name))) continue;
          const first = commits.reduce((min, [time]) => Math.min(min, Number(time)), Infinity);
          lifetimes.push(Math.max(0, ((Number(date) - first) * 1000) / DAY_MS));
        }
      }
      merged++;
    } else if (BOT_AUTHOR.test(author)) {
      continue;
    } else if (/\(#\d+\)$|^Merged PR \d+|\(pull request #\d+\)/.test(subject)) {
      merged++; // Squashed or rebased pull request
    } else {
      direct++;
    }
  }

  lifetimes.sort((a, b) => a - b);
  const median =
    lifetimes.length < MIN_LIFETIMES
      ? undefined
      : lifetimes[Math.floor((lifetimes.length - 1) / 2)];
  return {
    mainLine: {
      direct,
      merged,
      medianDays: median === undefined ? null : Math.round(median * 10) / 10,
    },
    mergedNames,
  };
}

function getMergedName(subject: string): string | null {
  const match =
    subject.match(/^Merge pull request #\d+ from [^/\s]+\/(\S+)/) ??
    subject.match(/^Merge (?:remote-tracking )?branch '(?:origin\/)?([^']+)'/) ??
    subject.match(/^Merged in (\S+) \(pull request/);
  return match?.[1] ?? null;
}

function isPull(subject: string): boolean {
  return /^Merge branch '[^']+' of /.test(subject);
}

function detectStrategy(
  branches: BranchFacts[],
  defaultBranch: string,
  mainLine: MainLine,
  mergedNames: string[]
): Pick<BranchingFacts, 'detected' | 'reasons'> {
  const quote = (names: string[]) =>
    names
      .slice(0, 3)
      .map((name) => `"${name}"`)
      .join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '');
  const names = branches.map((branch) => branch.name);
  const newest = Math.max(...branches.map((branch) => Date.parse(branch.lastCommitDate)));

  // A "develop" that nobody uses anymore says nothing about how the project works today
  const develop = branches.find((branch) => DEVELOP.test(branch.name));
  const main = names.find((name) => MAIN.test(name));
  const isDevelopUsed =
    develop && newest - Date.parse(develop.lastCommitDate) <= 180 * DAY_MS ? develop.name : null;
  if (main && isDevelopUsed) {
    const flowNames = [
      ...new Set([...names, ...mergedNames].filter((name) => GIT_FLOW_MERGE.test(name))),
    ];
    return {
      detected: 'git-flow',
      reasons: [
        `"${isDevelopUsed}" is used next to "${main}"`,
        flowNames.length > 0
          ? `Release or hotfix branches: ${quote(flowNames)}`
          : 'No release or hotfix branches were found, so it is a simplified form',
      ],
    };
  }

  const others = names.filter((name) => name !== defaultBranch);
  const environments = others.filter((name) => ENVIRONMENT.test(name));
  const releases = others.filter((name) => RELEASE.test(name));
  if (environments.length > 0 || releases.length > 1) {
    return {
      detected: 'release-branches',
      reasons: [
        ...(environments.length > 0 ? [`Branches for environments: ${quote(environments)}`] : []),
        ...(releases.length > 0 ? [`Release branches: ${quote(releases)}`] : []),
      ],
    };
  }

  const { direct, merged, medianDays } = mainLine;
  const total = direct + merged;
  if (total < MIN_MAIN_LINE_COMMITS) {
    return {
      detected: 'unclear',
      reasons: [`Only ${total} commits on "${defaultBranch}", which is too few to tell`],
    };
  }
  const mergedPercent = Math.round((merged / total) * 100);
  const reasons = [
    `${mergedPercent}% of the last ${total} changes on "${defaultBranch}" came from merged branches or pull requests, the others were committed directly`,
    ...(medianDays === null
      ? []
      : [
          `Half of the merged branches took ${medianDays} days or less, from first commit to merge`,
        ]),
  ];
  if (mergedPercent <= 20) return { detected: 'trunk-based', reasons };
  if (mergedPercent < 50) return { detected: 'unclear', reasons };
  return {
    detected: medianDays !== null && medianDays <= 2 ? 'trunk-based' : 'github-flow',
    reasons,
  };
}

function isPermanent(name: string, strategy: BranchingStrategy | 'unclear'): boolean {
  if (MAIN.test(name) || PAGES.test(name)) return true;
  if (strategy === 'git-flow') return DEVELOP.test(name);
  if (strategy === 'release-branches') return RELEASE.test(name) || ENVIRONMENT.test(name);
  // With an unclear strategy, better not call them abandoned
  return (
    strategy === 'unclear' && (DEVELOP.test(name) || ENVIRONMENT.test(name) || RELEASE.test(name))
  );
}

/**
 * What to do about each branch, by the strategy that was set for the repository, or else by the
 * one that was detected
 */
export function judgeBranches(
  facts: BranchingFacts,
  setStrategy: BranchingStrategy | undefined,
  now: Date = new Date()
): BranchingAnalysis {
  const strategy = setStrategy ?? facts.detected;
  const limits = LIMITS[strategy];
  const daysSince = (date: string) =>
    Math.max(0, Math.floor((now.getTime() - Date.parse(date)) / DAY_MS));

  const branches = facts.branches.map((branch): BranchState => {
    const daysSinceFirstCommit = daysSince(branch.firstCommitDate);
    const daysSinceLastCommit = daysSince(branch.lastCommitDate);
    let status: BranchState['status'] = 'active';
    if (branch.name === facts.defaultBranch || isPermanent(branch.name, strategy)) {
      status = 'permanent';
    } else if (branch.mergedBy) {
      status = 'merged';
    } else if (daysSinceLastCommit > limits.abandoned) {
      status = 'abandoned';
    } else if (daysSinceFirstCommit > limits.drifting && branch.behind > 0) {
      status = 'drifting';
    }
    return { ...branch, status, daysSinceFirstCommit, daysSinceLastCommit };
  });
  return { ...facts, strategy, isStrategySet: setStrategy !== undefined, limits, branches };
}

/**
 * The branches of people that someone should do something about
 */
export function countProblemBranches({ branches }: BranchingAnalysis): number {
  return branches.filter(
    ({ isBot, status }) => !isBot && status !== 'permanent' && status !== 'active'
  ).length;
}
