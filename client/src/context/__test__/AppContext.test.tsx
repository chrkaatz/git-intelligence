import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { AppProvider } from '../AppContext';
import { useApp } from '../../hooks/useApp';
import { getProjects, getRepositories } from '../../api';

vi.mock('../../api');

const mockGetProjects = vi.mocked(getProjects);

function State() {
  const { projects, loading, error } = useApp();
  return <p>{loading ? 'loading' : (error ?? projects.map((p) => p.name).join())}</p>;
}

describe('AppContext', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(getRepositories).mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const renderFor = async (ms: number) => {
    render(
      <AppProvider>
        <State />
      </AppProvider>
    );
    await act(() => vi.advanceTimersByTimeAsync(ms));
  };

  it('should retry the first load while the server is not ready', async () => {
    mockGetProjects
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockResolvedValue([{ id: '1', name: 'Project' }]);

    await renderFor(500);
    expect(screen.getByText('loading')).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(screen.getByText('Project')).toBeInTheDocument();
    expect(mockGetProjects).toHaveBeenCalledTimes(2);
  });

  it('should show an error after the last attempt', async () => {
    mockGetProjects.mockRejectedValue(new Error('Network Error'));

    await renderFor(6000);

    expect(screen.getByText('Failed to load data')).toBeInTheDocument();
    expect(mockGetProjects).toHaveBeenCalledTimes(4);
  });
});
