import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { BranchingAnalysis, BranchState } from '../../api';
import { BranchingSection } from '../BranchingSection';

const branch = (name: string, status: BranchState['status'], isBot = false): BranchState => ({
  name,
  status,
  isBot,
  lastAuthor: 'Ada',
  firstCommitDate: '2024-01-01T00:00:00Z',
  lastCommitDate: '2024-01-02T00:00:00Z',
  daysSinceFirstCommit: 2,
  daysSinceLastCommit: 1,
  base: 'main',
  ahead: 3,
  behind: 4,
  mergedBy: status === 'merged' ? 'squash' : null,
});

const branching: BranchingAnalysis = {
  strategy: 'unclear',
  detected: 'unclear',
  isStrategySet: false,
  reasons: ['Only 3 commits'],
  limits: { abandoned: 60, drifting: 30 },
  defaultBranch: 'main',
  mainLine: { direct: 3, merged: 0, medianDays: null },
  isShallow: false,
  branches: [
    branch('main', 'permanent'),
    branch('done', 'merged'),
    branch('dependabot/x', 'merged', true),
  ],
};

describe('BranchingSection', () => {
  it('should list the branches by what to do about them', () => {
    render(<BranchingSection branching={branching} onStrategyChange={vi.fn()} />);

    expect(screen.getByText('Safe to delete (1)')).toBeInTheDocument();
    expect(screen.getByText('Bots (1)')).toBeInTheDocument();
    expect(screen.queryByText(/^Abandoned/)).not.toBeInTheDocument();
    expect(screen.getAllByText('Merged into main (squashed)')).toHaveLength(2);
    expect(screen.getByText('Only 3 commits')).toBeInTheDocument();
  });

  it('should set the strategy, and go back to the detected one', async () => {
    const onStrategyChange = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <BranchingSection branching={branching} onStrategyChange={onStrategyChange} />
    );
    const select = screen.getByLabelText('Strategy');
    fireEvent.change(select, { target: { value: 'git-flow' } });
    expect(onStrategyChange).toHaveBeenCalledWith('git-flow');
    await waitFor(() => expect(select).toBeEnabled());

    rerender(
      <BranchingSection
        branching={{ ...branching, strategy: 'git-flow', isStrategySet: true }}
        onStrategyChange={onStrategyChange}
      />
    );
    expect(select).toHaveValue('git-flow');
    fireEvent.change(select, { target: { value: '' } });
    expect(onStrategyChange).toHaveBeenLastCalledWith(null);
    await waitFor(() => expect(select).toBeEnabled());
  });
});
