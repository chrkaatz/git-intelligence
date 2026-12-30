import { useState } from 'react';
import { GitBranch } from 'lucide-react';
import type { BranchingAnalysis, BranchingStrategy, BranchState } from '../api';
import { getStrategyLabel, STRATEGIES } from '../branching';

interface BranchingSectionProps {
  branching: BranchingAnalysis;
  // Null to detect it
  onStrategyChange: (strategy: BranchingStrategy | null) => Promise<void>;
}

const CARD = 'bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-6';
const CELL = 'px-4 py-3 text-sm text-gray-500 dark:text-gray-400';
const MAX_ROWS = 100;

export function BranchingSection({ branching, onStrategyChange }: BranchingSectionProps) {
  const [isSaving, setIsSaving] = useState(false);
  const { strategy, isStrategySet, detected, reasons, limits, defaultBranch } = branching;

  const byStatus = (status: BranchState['status']) =>
    branching.branches.filter((branch) => !branch.isBot && branch.status === status);
  const bots = branching.branches.filter((branch) => branch.isBot);
  const base = defaultBranch ? `"${defaultBranch}"` : 'the default branch';

  const handleChange = async (value: string) => {
    setIsSaving(true);
    try {
      await onStrategyChange(value ? (value as BranchingStrategy) : null);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
          <GitBranch className="w-5 h-5 text-blue-500" />
          Branching
        </h2>
        <p className="text-sm text-gray-600 dark:text-gray-400">
          How this repository works with branches, and which of them need attention. These are
          always all branches, whatever is selected above.
        </p>
      </div>

      <div className={CARD}>
        <label className="flex flex-wrap items-center gap-3 font-medium text-gray-900 dark:text-white">
          Strategy
          <select
            value={isStrategySet ? strategy : ''}
            disabled={isSaving}
            onChange={(event) => handleChange(event.target.value)}
            className="max-w-full rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-normal text-gray-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300"
          >
            <option value="">Detected: {getStrategyLabel(detected)}</option>
            {STRATEGIES.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <p className="mt-4 text-sm text-gray-600 dark:text-gray-400">
          {isStrategySet
            ? `You selected this. The history looks like: ${getStrategyLabel(detected)}`
            : 'What the history shows:'}
        </p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-gray-600 dark:text-gray-400">
          {reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
        {detected === 'unclear' && !isStrategySet && (
          <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">
            If you know the strategy, select it, so that the branches are judged by it.
          </p>
        )}
        {branching.isShallow && (
          <p className="mt-3 text-sm text-yellow-700 dark:text-yellow-400">
            This is a shallow clone without the older commits, so some of this can be wrong. Run
            "git fetch --unshallow" in it to get them.
          </p>
        )}
      </div>

      <BranchTable
        title="Safe to delete"
        description="Everything in these branches is already merged."
        branches={byStatus('merged')}
      />
      <BranchTable
        title="Abandoned"
        description={`Not merged, and without a new commit for more than ${limits.abandoned} days.`}
        branches={byStatus('abandoned')}
      />
      <BranchTable
        title="Drifting"
        description={`Still in use, but open for more than ${limits.drifting} days while the branch they came from has moved on.`}
        branches={byStatus('drifting')}
      />
      <BranchTable
        title="Active"
        description="Nothing to do."
        branches={byStatus('active')}
        isCollapsed
      />
      <BranchTable
        title="Bots"
        description="Open updates by Dependabot, Renovate and others. Many old ones mean that nobody merges them."
        branches={bots}
        isCollapsed
      />
      <BranchTable
        title="Permanent"
        description={`${base} and the branches that this strategy keeps.`}
        branches={byStatus('permanent')}
        isCollapsed
      />
    </div>
  );
}

interface BranchTableProps {
  title: string;
  description: string;
  branches: BranchState[];
  isCollapsed?: boolean;
}

function BranchTable({ title, description, branches, isCollapsed }: BranchTableProps) {
  if (branches.length === 0) return null;
  return (
    <details open={!isCollapsed} className={CARD}>
      <summary className="cursor-pointer text-lg font-medium text-gray-900 dark:text-white">
        {title} ({branches.length})
      </summary>
      <p className="mt-2 mb-4 text-sm text-gray-600 dark:text-gray-400">{description}</p>
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
          <thead>
            <tr>
              {['Branch', 'Last commit', 'By', 'Age', 'Own commits', 'Behind', 'State'].map(
                (header) => (
                  <th
                    key={header}
                    className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    {header}
                  </th>
                )
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
            {branches.slice(0, MAX_ROWS).map((branch) => (
              <tr key={branch.name}>
                <td className="px-4 py-3 text-sm font-mono text-gray-900 dark:text-gray-100">
                  {branch.name}
                </td>
                <td className={CELL}>{formatDays(branch.daysSinceLastCommit)} ago</td>
                <td className={CELL}>{branch.lastAuthor}</td>
                <td className={CELL}>{formatDays(branch.daysSinceFirstCommit)}</td>
                <td className={CELL}>{branch.base ? branch.ahead : ''}</td>
                <td className={CELL}>{branch.base ? branch.behind : ''}</td>
                <td className={CELL}>{getState(branch)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {branches.length > MAX_ROWS && (
        <p className="mt-4 text-sm text-gray-500 dark:text-gray-400">
          Only the {MAX_ROWS} oldest are shown.
        </p>
      )}
    </details>
  );
}

function formatDays(days: number): string {
  return days === 1 ? '1 day' : `${days} days`;
}

function getState({ base, mergedBy }: BranchState): string {
  if (!base) return '';
  switch (mergedBy) {
    case 'merge':
      return `Merged into ${base}`;
    case 'rebase':
      return `Merged into ${base} (rebased)`;
    case 'squash':
      return `Merged into ${base} (squashed)`;
    default:
      return `Not merged into ${base}`;
  }
}
