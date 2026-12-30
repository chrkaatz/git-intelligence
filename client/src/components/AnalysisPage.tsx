import { Outlet, useRouterState } from '@tanstack/react-router';
import { useBranch } from '../branch';
import { useDateRange } from '../dateRange';
import { BranchFilter } from './BranchFilter';
import { DateRangeFilter } from './DateRangeFilter';

/**
 * The current page. Pages of a repository or project have analyses, so they get the filters.
 */
export function AnalysisPage() {
  const params = useRouterState({
    select: (state): { repoId?: string; projectId?: string } => state.matches.at(-1)?.params ?? {},
  });
  const { repoId, projectId } = params;
  const { preset, since, until } = useDateRange();
  const branch = useBranch(repoId);
  return (
    <>
      {(repoId || projectId) && (
        <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2">
          <BranchFilter key={repoId} repoId={repoId} />
          <DateRangeFilter />
        </div>
      )}
      {/* The key makes the page load again when a filter changes */}
      <Outlet key={`${preset}|${since}|${until}|${branch}`} />
    </>
  );
}
