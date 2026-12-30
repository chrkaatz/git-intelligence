import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { getDateRangeParams, setDateRange } from '../../dateRange';
import { DateRangeFilter } from '../DateRangeFilter';

describe('DateRangeFilter', () => {
  afterEach(() => {
    setDateRange({ preset: 'all' });
  });

  const select = (preset: string) =>
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: preset } });

  it('should apply a preset at once', () => {
    render(<DateRangeFilter />);
    select('6m');
    expect(getDateRangeParams().since).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    select('all');
    expect(getDateRangeParams()).toEqual({});
  });

  it('should only apply custom dates on submit, and only in the right order', () => {
    render(<DateRangeFilter />);
    select('custom');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2024-05-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2024-04-01' } });
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Apply' }).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2024-06-01' } });
    expect(getDateRangeParams()).toEqual({});
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(getDateRangeParams()).toEqual({ since: '2024-05-01', until: '2024-06-01' });
  });
});
