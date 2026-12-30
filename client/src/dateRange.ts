import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'dateRange';

export const DATE_RANGE_PRESETS = [
  { id: 'all', label: 'All time' },
  { id: '30d', label: 'Last 30 days' },
  { id: '3m', label: 'Last 3 months' },
  { id: '6m', label: 'Last 6 months' },
  { id: '12m', label: 'Last 12 months' },
  { id: 'custom', label: 'Custom' },
] as const;

export type DateRangePreset = (typeof DATE_RANGE_PRESETS)[number]['id'];

export interface DateRangeSelection {
  preset: DateRangePreset;
  // Only for the custom preset, as YYYY-MM-DD
  since?: string;
  until?: string;
}

const ALL_TIME: DateRangeSelection = { preset: 'all' };

function load(): DateRangeSelection {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    return DATE_RANGE_PRESETS.some((preset) => preset.id === saved?.preset) ? saved : ALL_TIME;
  } catch {
    return ALL_TIME;
  }
}

let selection = load();
const listeners = new Set<() => void>();

export function setDateRange(newSelection: DateRangeSelection): void {
  selection = newSelection;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(selection));
  listeners.forEach((listener) => {
    listener();
  });
}

export function useDateRange(): DateRangeSelection {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => selection
  );
}

function monthsAgo(months: number, today: Date): Date {
  const date = new Date(today.getFullYear(), today.getMonth() - months, today.getDate());
  // The day may not exist in that month, like February 30. Then it is the last day of the month.
  return date.getDate() === today.getDate()
    ? date
    : new Date(date.getFullYear(), date.getMonth(), 0);
}

function formatDay(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * The selected range as request parameters. Empty for all time.
 */
export function getDateRangeParams(
  { preset, since, until }: DateRangeSelection = selection,
  today: Date = new Date()
): { since?: string; until?: string } {
  switch (preset) {
    case 'all':
      return {};
    case 'custom':
      return { since: since || undefined, until: until || undefined };
    case '30d':
      return {
        since: formatDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30)),
      };
    default:
      return { since: formatDay(monthsAgo(parseInt(preset, 10), today)) };
  }
}
