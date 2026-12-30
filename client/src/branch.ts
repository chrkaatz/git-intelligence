import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'branches';

/**
 * Stands for the default branch of each repository, also on the server
 */
export const DEFAULT_BRANCH = ':default';
export const ALL_BRANCHES = '';

interface BranchSelection {
  // For everything without a branch of its own
  everywhere: typeof ALL_BRANCHES | typeof DEFAULT_BRANCH;
  // Names of branches by repository ID
  repositories: Record<string, string>;
}

const NOTHING_SELECTED: BranchSelection = { everywhere: ALL_BRANCHES, repositories: {} };

function load(): BranchSelection {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    return saved && typeof saved.repositories === 'object' ? saved : NOTHING_SELECTED;
  } catch {
    return NOTHING_SELECTED;
  }
}

let selection = load();
const listeners = new Set<() => void>();

function save(newSelection: BranchSelection): void {
  selection = newSelection;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(selection));
  listeners.forEach((listener) => {
    listener();
  });
}

/**
 * ALL_BRANCHES, DEFAULT_BRANCH or the name of a branch. Without a repository, for projects, it is
 * never the name of a branch.
 */
export function getBranch(repoId?: string): string {
  return (repoId && selection.repositories[repoId]) || selection.everywhere;
}

/**
 * All branches and the default branch are selected for every repository, but the name of a branch
 * only for this one
 */
export function setBranch(repoId: string | undefined, branch: string): void {
  const { [repoId ?? '']: _, ...repositories } = selection.repositories;
  if (branch === ALL_BRANCHES || branch === DEFAULT_BRANCH) {
    save({ everywhere: branch, repositories });
  } else if (repoId) {
    save({ ...selection, repositories: { ...repositories, [repoId]: branch } });
  }
}

/**
 * For a branch that was deleted
 */
export function forgetBranch(repoId: string): void {
  setBranch(repoId, selection.everywhere);
}

export function useBranch(repoId?: string): string {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => getBranch(repoId)
  );
}

/**
 * The selected branch as request parameter. Empty for all branches.
 */
export function getBranchParams(repoId?: string): { branch?: string } {
  const branch = getBranch(repoId);
  return branch ? { branch } : {};
}
