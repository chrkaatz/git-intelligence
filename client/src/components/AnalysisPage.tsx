import { Outlet, useRouterState } from '@tanstack/react-router';
import { useDateRange } from '../dateRange';
import { DateRangeFilter } from './DateRangeFilter';

/**
 * The current page. Pages of a repository or project have analyses, so they get the date filter.
 */
export function AnalysisPage() {
  const hasAnalysis = useRouterState({
    select: (state) =>
      state.matches.some((match) => 'repoId' in match.params || 'projectId' in match.params),
  });
  const { preset, since, until } = useDateRange();
  return (
    <>
      {hasAnalysis && <DateRangeFilter />}
      {/* The key makes the page load again when the range changes */}
      <Outlet key={`${preset}|${since}|${until}`} />
    </>
  );
}
