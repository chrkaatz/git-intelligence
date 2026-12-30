import type { BranchingAnalysis, BranchingStrategy, BranchState } from './api';

export const STRATEGIES: { id: BranchingStrategy; label: string }[] = [
  { id: 'trunk-based', label: 'Trunk based' },
  { id: 'github-flow', label: 'GitHub flow (short branches, pull requests)' },
  { id: 'git-flow', label: 'Git flow (develop, release and hotfix branches)' },
  { id: 'release-branches', label: 'Release or environment branches' },
];

export function getStrategyLabel(strategy: BranchingAnalysis['strategy']): string {
  return STRATEGIES.find(({ id }) => id === strategy)?.label ?? 'Not clear';
}

/**
 * The branches of people that someone should do something about
 */
export function getProblemBranches({ branches }: BranchingAnalysis): BranchState[] {
  return branches.filter(
    ({ isBot, status }) => !isBot && status !== 'permanent' && status !== 'active'
  );
}
