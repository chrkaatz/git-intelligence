import { useState, type FormEvent } from 'react';
import {
  DATE_RANGE_PRESETS,
  getDateRangeParams,
  setDateRange,
  useDateRange,
  type DateRangePreset,
} from '../dateRange';

const INPUT_CLASS =
  'rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:[color-scheme:dark]';

export function DateRangeFilter() {
  const selection = useDateRange();
  const [preset, setPreset] = useState(selection.preset);
  const [since, setSince] = useState(selection.since ?? '');
  const [until, setUntil] = useState(selection.until ?? '');

  const isOutOfOrder = Boolean(since && until && since > until);

  const handlePresetChange = (newPreset: DateRangePreset) => {
    setPreset(newPreset);
    if (newPreset === 'custom') {
      // Start with the days of the last preset. Nothing is loaded before "Apply".
      const current = getDateRangeParams(selection);
      setSince(current.since ?? '');
      setUntil(current.until ?? '');
    } else {
      setDateRange({ preset: newPreset });
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!isOutOfOrder) {
      setDateRange({ preset: 'custom', since, until });
    }
  };

  return (
    <form onSubmit={handleSubmit} className="mb-4 flex flex-wrap items-center gap-2 text-sm">
      <label className="flex items-center gap-2 text-gray-500 dark:text-gray-400">
        Period
        <select
          value={preset}
          onChange={(event) => handlePresetChange(event.target.value as DateRangePreset)}
          className={INPUT_CLASS}
        >
          {DATE_RANGE_PRESETS.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {preset === 'custom' && (
        <>
          <label className="flex items-center gap-2 text-gray-500 dark:text-gray-400">
            From
            <input
              type="date"
              min="1970-01-01"
              max="9999-12-31"
              value={since}
              onChange={(event) => setSince(event.target.value)}
              className={INPUT_CLASS}
            />
          </label>
          <label className="flex items-center gap-2 text-gray-500 dark:text-gray-400">
            To
            <input
              type="date"
              min="1970-01-01"
              max="9999-12-31"
              value={until}
              onChange={(event) => setUntil(event.target.value)}
              className={INPUT_CLASS}
            />
          </label>
          <button
            type="submit"
            disabled={isOutOfOrder}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Apply
          </button>
          {isOutOfOrder && (
            <span role="alert" className="text-red-600 dark:text-red-400">
              The start is after the end.
            </span>
          )}
        </>
      )}
      {selection.preset !== 'all' && (
        <span className="text-gray-400 dark:text-gray-500">
          Counts the commits of this period. Files, branches and dependencies are the current ones.
        </span>
      )}
    </form>
  );
}
