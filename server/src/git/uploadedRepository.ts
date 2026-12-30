import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { EXTRACTED_SUFFIX, getUploadDir, PARTIAL_SUFFIX } from '../config/uploads.js';

// Git settings can name commands that git runs, such as core.sshCommand. An uploaded repository
// only keeps the ones that are needed to read and fetch it.
const KEPT_SETTINGS = [
  /^core\.(repositoryformatversion|filemode|bare|ignorecase|precomposeunicode|symlinks|autocrlf|eol)$/,
  /^extensions\.(objectformat|refstorage|partialclone)$/,
  /^remote\..+\.(url|fetch|promisor|partialclonefilter)$/s,
  /^branch\..+\.(remote|merge)$/s,
];

// No ext::command and no paths on this computer
export const REMOTE_URL = /^(https?|ssh|git):\/\/[^-]|^[\w.][\w.@-]+:[^:\\/-]/i;

// Submodules have their own settings, so git must not go into them
const ADDED_SETTINGS: [string, string][] = [
  ['fetch.recursesubmodules', 'false'],
  ['submodule.recurse', 'false'],
  ['diff.ignoresubmodules', 'all'],
];

// These also hold commands or settings, or refer to a place that does
const REMOVED_FILES = ['hooks', 'modules', 'config.worktree', 'commondir', 'worktrees'];

/**
 * The root of the repository in the folder that an archive was extracted to,
 * or null if there is no .git folder.
 */
export function findUploadedRepository(extractPath: string): string | null {
  const items = fs.readdirSync(extractPath).filter((item) => item !== '__MACOSX');
  // A single folder is a wrapper around the repository
  const repoPath =
    items.length === 1 && items[0] !== '.git' ? path.join(extractPath, items[0]) : extractPath;

  // Not followed if it is a link or a file, as these lead out of the uploaded folder
  const gitDir = fs.lstatSync(path.join(repoPath, '.git'), { throwIfNoEntry: false });
  return gitDir?.isDirectory() ? repoPath : null;
}

/**
 * Removes everything from an uploaded repository that makes git run commands.
 * Has to be called before any other git command in it.
 */
export function secureUploadedRepository(repoPath: string): void {
  const gitDir = path.join(repoPath, '.git');
  const configFile = path.join(gitDir, 'config');

  const settings = fs.existsSync(configFile)
    ? readSettings(configFile).filter(
        ([key, value]) =>
          KEPT_SETTINGS.some((kept) => kept.test(key)) &&
          (!/^remote\..+\.url$/s.test(key) || REMOTE_URL.test(value))
      )
    : [];

  for (const file of [...REMOVED_FILES, 'config']) {
    fs.rmSync(path.join(gitDir, file), { recursive: true, force: true });
  }
  fs.writeFileSync(configFile, [...settings, ...ADDED_SETTINGS].map(formatSetting).join(''));
}

/**
 * Secures the repositories that were uploaded before this was done on upload, and removes the
 * clones that were not finished when the server was stopped
 */
export function secureExistingUploads(): void {
  const uploadDir = getUploadDir();
  if (!fs.existsSync(uploadDir)) return;

  for (const folder of fs.readdirSync(uploadDir)) {
    try {
      if (folder.endsWith(PARTIAL_SUFFIX)) {
        fs.rmSync(path.join(uploadDir, folder), { recursive: true, force: true });
      }
      if (!folder.endsWith(EXTRACTED_SUFFIX)) continue;
      const repoPath = findUploadedRepository(path.join(uploadDir, folder));
      if (repoPath) secureUploadedRepository(repoPath);
    } catch (error) {
      console.error(`Failed to secure or remove ${folder}:`, error);
    }
  }
}

function readSettings(configFile: string): [string, string][] {
  // Not run in the repository, as git would then already use its settings
  const output = execFileSync(
    'git',
    ['config', '--file', path.resolve(configFile), '--no-includes', '--list', '-z'],
    { cwd: path.parse(process.cwd()).root, encoding: 'utf-8', maxBuffer: 100 * 1024 * 1024 }
  );
  return output
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      // A setting without a value means true
      const [, key, value] = entry.match(/^([^\n]*)(?:\n(.*))?$/s)!;
      return [key, value ?? 'true'];
    });
}

function formatSetting([key, value]: [string, string]): string {
  const [, section, subsection, name] = key.match(/^([^.]+)\.(?:(.*)\.)?([^.]+)$/s)!;
  const escape = (text: string) => text.replace(/[\\"]/g, '\\$&');
  const header = subsection === undefined ? section : `${section} "${escape(subsection)}"`;
  return `[${header}]\n\t${name} = "${escape(value).replace(/\n/g, '\\n')}"\n`;
}
