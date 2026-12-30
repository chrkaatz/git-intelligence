import { AsyncLocalStorage } from 'async_hooks';

/**
 * Days as YYYY-MM-DD in the server's timezone, both included
 */
export interface DateRange {
  since?: string;
  until?: string;
}

const dateRangeContext = new AsyncLocalStorage<DateRange>();

/**
 * Runs fn so that every analysis in it only counts the commits of the range
 */
export function runWithDateRange<T>(range: DateRange, fn: () => T): T {
  return dateRangeContext.run(range, fn);
}

export function getDateRange(): DateRange {
  return dateRangeContext.getStore() ?? {};
}

/**
 * Arguments for git log. Every log that counts commits needs them. Git goes by the date of the
 * committer, which is newer than the date of the author after a rebase.
 */
export function getDateRangeArgs({ since, until }: DateRange = getDateRange()): string[] {
  // Without a time, git would use the current time of the day
  return [
    ...(since ? [`--since=${since}T00:00:00`] : []),
    ...(until ? [`--until=${until}T23:59:59`] : []),
  ];
}

/**
 * To be added to cache keys. Empty without a range.
 */
export function getDateRangeKey(): string {
  const { since, until } = getDateRange();
  return since || until ? `|${since ?? ''}..${until ?? ''}` : '';
}

/**
 * The day that ages count up to: the end of the range, or now
 */
export function getAnalysisDate(): Date {
  const { until } = getDateRange();
  const now = new Date();
  const end = until ? new Date(`${until}T23:59:59`) : now;
  return end < now ? end : now;
}

/**
 * Runs the analysis once more with the commits from before the range, for the results that are
 * wrong without them, like ages and totals. Returns null if the range has no start.
 */
export async function analyzeWithEarlierCommits<T>(analyze: () => Promise<T>): Promise<T | null> {
  const { since, until } = getDateRange();
  return since ? runWithDateRange({ until }, analyze) : null;
}

/**
 * Cuts off what is before the start of the range, but keeps the last value from before it as
 * the value at the start
 */
export function startHistoryAtRange<T extends { date: string }>(history: T[]): T[] {
  const { since } = getDateRange();
  if (!since) return history;
  const inRange = history.filter((entry) => entry.date >= since);
  const before = history.filter((entry) => entry.date < since).at(-1);
  return before && inRange[0]?.date !== since ? [{ ...before, date: since }, ...inRange] : inRange;
}

function parseDay(value: unknown, name: string): string | undefined {
  if (value === undefined || value === '') return undefined;
  // The conversion back finds days that don't exist, like 2024-02-30
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value < '1970-01-01' ||
    Number.isNaN(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  ) {
    throw new Error(`"${name}" has to be a date like 2024-12-31`);
  }
  return value;
}

export function parseDateRange(query: { since?: unknown; until?: unknown }): DateRange {
  const since = parseDay(query.since, 'since');
  const until = parseDay(query.until, 'until');
  if (since && until && since > until) {
    throw new Error('"since" has to be before "until"');
  }
  return { since, until };
}
