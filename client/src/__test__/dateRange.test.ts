import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDateRangeParams, setDateRange } from '../dateRange';

describe('dateRange', () => {
  afterEach(() => {
    setDateRange({ preset: 'all' });
  });

  it('should have no parameters for all time', () => {
    expect(getDateRangeParams({ preset: 'all' })).toEqual({});
  });

  it('should count the presets back from today', () => {
    const today = new Date(2024, 0, 15, 23, 59);
    expect(getDateRangeParams({ preset: '30d' }, today)).toEqual({ since: '2023-12-16' });
    expect(getDateRangeParams({ preset: '3m' }, today)).toEqual({ since: '2023-10-15' });
    expect(getDateRangeParams({ preset: '12m' }, today)).toEqual({ since: '2023-01-15' });
  });

  it('should use the last day of a shorter month', () => {
    const today = new Date(2024, 4, 31);
    expect(getDateRangeParams({ preset: '3m' }, today)).toEqual({ since: '2024-02-29' });
  });

  it('should leave out an empty side of a custom range', () => {
    expect(getDateRangeParams({ preset: 'custom', since: '2024-01-01', until: '' })).toEqual({
      since: '2024-01-01',
    });
  });

  it('should keep the selection after a reload, and ignore a broken one', async () => {
    setDateRange({ preset: 'custom', since: '2024-01-01', until: '2024-02-01' });
    vi.resetModules();
    const reloaded = await import('../dateRange');
    expect(reloaded.getDateRangeParams()).toEqual({ since: '2024-01-01', until: '2024-02-01' });

    localStorage.setItem('dateRange', '{"preset":"unknown"}');
    vi.resetModules();
    expect((await import('../dateRange')).getDateRangeParams()).toEqual({});
  });
});
