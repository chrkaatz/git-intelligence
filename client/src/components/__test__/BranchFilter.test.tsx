import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getBranches } from '../../api';
import { getBranchParams, setBranch } from '../../branch';
import { BranchFilter } from '../BranchFilter';

vi.mock('../../api', () => ({ getBranches: vi.fn() }));

describe('BranchFilter', () => {
  beforeEach(() => {
    setBranch('repo', '');
    vi.mocked(getBranches).mockResolvedValue({
      branches: ['feature', 'main'],
      defaultBranch: 'main',
    });
  });

  const select = (value: string) =>
    fireEvent.change(screen.getByLabelText('Branch'), { target: { value } });

  it('should select a branch only for its repository', async () => {
    render(<BranchFilter repoId="repo" />);
    await screen.findByRole('option', { name: 'feature' });
    select('feature');

    expect(getBranchParams('repo')).toEqual({ branch: 'feature' });
    expect(getBranchParams('other')).toEqual({});
    expect(getBranchParams()).toEqual({});
  });

  it('should select the default branch everywhere', async () => {
    render(<BranchFilter repoId="repo" />);
    await screen.findByRole('option', { name: 'Default branch (main)' });
    select(':default');

    expect(getBranchParams('repo')).toEqual({ branch: ':default' });
    expect(getBranchParams('other')).toEqual({ branch: ':default' });
    expect(getBranchParams()).toEqual({ branch: ':default' });
  });

  it('should not offer single branches for a project', () => {
    vi.mocked(getBranches).mockClear();
    render(<BranchFilter />);

    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'All branches',
      'Default branch',
    ]);
    expect(getBranches).not.toHaveBeenCalled();
  });

  it('should forget a branch that was deleted', async () => {
    setBranch('repo', 'deleted');
    render(<BranchFilter repoId="repo" />);
    expect(screen.getByLabelText('Branch')).toHaveValue('deleted');

    await waitFor(() => expect(getBranchParams('repo')).toEqual({}));
    expect(screen.getByLabelText('Branch')).toHaveValue('');
  });
});
