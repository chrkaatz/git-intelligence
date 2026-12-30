import { useEffect, useState } from 'react';
import { getBranches, type BranchList } from '../api';
import { ALL_BRANCHES, DEFAULT_BRANCH, forgetBranch, setBranch, useBranch } from '../branch';

interface BranchFilterProps {
  // Not set for projects. Only what all repositories have can be selected there.
  repoId?: string;
}

/**
 * Needs the repository ID as key, as the branches of the last repository would stay otherwise
 */
export function BranchFilter({ repoId }: BranchFilterProps) {
  const selected = useBranch(repoId);
  const [list, setList] = useState<BranchList | null>(null);

  useEffect(() => {
    if (!repoId) return;
    let isCurrent = true;
    getBranches(repoId)
      .then((newList) => {
        if (isCurrent) setList(newList);
      })
      .catch((error) => console.error('Failed to load the branches:', error));
    return () => {
      isCurrent = false;
    };
  }, [repoId]);

  const isBranch = selected !== ALL_BRANCHES && selected !== DEFAULT_BRANCH;
  const isDeleted = isBranch && list !== null && !list.branches.includes(selected);
  useEffect(() => {
    if (repoId && isDeleted) forgetBranch(repoId);
  }, [repoId, isDeleted]);

  // Until the branches are loaded, there is only the selected one
  const branches = list?.branches ?? (isBranch ? [selected] : []);

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <label className="flex items-center gap-2 text-gray-500 dark:text-gray-400">
        Branch
        <select
          value={selected}
          onChange={(event) => setBranch(repoId, event.target.value)}
          className="max-w-64 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300"
        >
          <option value={ALL_BRANCHES}>All branches</option>
          <option value={DEFAULT_BRANCH}>
            {list?.defaultBranch ? `Default branch (${list.defaultBranch})` : 'Default branch'}
          </option>
          {branches.length > 0 && (
            <optgroup label="Only in this repository">
              {branches.map((branch) => (
                <option key={branch} value={branch}>
                  {branch}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
    </div>
  );
}
