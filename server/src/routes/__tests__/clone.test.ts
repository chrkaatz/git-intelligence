import { execFileSync } from 'child_process';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDb } from '../../db/__tests__/helpers';
import { getDb, resetDb } from '../../db/database';
import { addProject, removeProject } from '../../db/projects';
import { getRepositories, removeRepository } from '../../db/repositories';
import { getErrorMessage, parseCloneUrl } from '../../git/clone';
import { secureExistingUploads } from '../../git/uploadedRepository';
import cloneRouter from '../clone';

vi.mock('../../db/database', async () => ({
  ...(await vi.importActual('../../db/database')),
  getDb: vi.fn(),
}));

const app = express();
app.use(express.json());
app.use('/clone', cloneRouter);

describe('clone', () => {
  let dir: string;
  let uploads: string;
  let source: string;
  let projectId: string;

  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=A', '-c', 'user.email=a@a', ...args], {
      cwd: source,
      encoding: 'utf-8',
    }).trim();

  /** Used instead of ssh. Its last argument is the command to run on the server. */
  const setSsh = (script: string) => {
    const file = path.join(dir, 'ssh');
    fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    vi.stubEnv('GIT_SSH_COMMAND', file);
  };

  const start = (body: object = {}) =>
    request(app)
      .post('/clone')
      .send({ projectId, url: `ssh://host.invalid${source}`, ...body });

  const waitUntilDone = (id: string) =>
    vi.waitFor(
      async () => {
        const { body } = await request(app).get(`/clone/${id}`);
        expect(body.status).not.toBe('running');
        return body;
      },
      { timeout: 10_000, interval: 50 }
    );

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-intelligence-'));
    uploads = path.join(dir, 'uploads');
    source = path.join(dir, 'source.git');
    fs.mkdirSync(source);
    git('init', '-q', '-b', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'first');
    git('branch', 'feature');
    vi.stubEnv('UPLOAD_DIR', uploads);
    vi.stubEnv('GIT_SSH_VARIANT', 'simple');
    setSsh('for command; do :; done; exec sh -c "$command"');
    vi.spyOn(console, 'error').mockImplementation(() => {});

    resetDb();
    const db = createTestDb({ projects: [], repositories: [], analysisCache: {} } as any);
    vi.mocked(getDb).mockResolvedValue(db as any);
    projectId = (await addProject('Project')).id;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('should clone a repository with all branches, and add it', async () => {
    const { status, body } = await start();
    expect(status).toBe(202);
    expect(body.status).toBe('running');

    const done = await waitUntilDone(body.id);

    expect(done).toMatchObject({
      status: 'completed',
      repository: { projectId, name: 'source', url: `ssh://host.invalid${source}` },
    });
    expect(await getRepositories(projectId)).toEqual([done.repository]);
    const branches = execFileSync('git', ['branch', '-r'], {
      cwd: done.repository.path,
      encoding: 'utf-8',
    });
    expect(branches).toContain('origin/feature');
    // Secured like an upload
    expect(fs.existsSync(path.join(done.repository.path, '.git/hooks'))).toBe(false);
    expect(fs.readdirSync(uploads)).toHaveLength(1);

    await removeRepository(done.repository.id);
    expect(fs.readdirSync(uploads)).toEqual([]);
  });

  it('should use the given name', async () => {
    const { body } = await start({ name: ' Mine ' });
    expect((await waitUntilDone(body.id)).repository.name).toBe('Mine');
  });

  it('should not clone the same repository twice into a project', async () => {
    const [first, second] = await Promise.all([start(), start()]);
    expect([first.status, second.status].sort()).toEqual([202, 409]);
    await waitUntilDone((first.status === 202 ? first : second).body.id);

    const again = await start({ url: `ssh://host.invalid${source.replace(/\.git$/, '')}/` });
    expect(again.status).toBe(409);
    expect(again.body.error).toContain('already in the project as "source"');
  });

  it('should stop git and remove the files when it is cancelled', async () => {
    const pidFile = path.join(dir, 'pid');
    setSsh(`echo $$ > '${pidFile}.new'; mv '${pidFile}.new' '${pidFile}'; exec sleep 60`);
    const { body } = await start();
    await vi.waitFor(() => expect(fs.existsSync(pidFile)).toBe(true), { timeout: 5000 });
    const pid = Number(fs.readFileSync(pidFile, 'utf-8'));

    const cancelled = await request(app).delete(`/clone/${body.id}`);

    expect(cancelled.body.status).toBe('cancelled');
    await vi.waitFor(
      () => {
        expect(() => process.kill(pid, 0)).toThrow();
        expect(fs.readdirSync(uploads)).toEqual([]);
      },
      { timeout: 5000 }
    );
    expect(await getRepositories(projectId)).toEqual([]);
    expect((await request(app).get(`/clone/${body.id}`)).body.status).toBe('cancelled');
  });

  it('should explain why it failed, and remove the files', async () => {
    setSsh('echo "git@host: Permission denied (publickey)." >&2; exit 255');
    const { body } = await start();
    const done = await waitUntilDone(body.id);
    expect(done.status).toBe('failed');
    expect(done.error).toContain('no access');
    expect(fs.readdirSync(uploads)).toEqual([]);
  });

  it('should refuse a repository without commits', async () => {
    fs.rmSync(source, { recursive: true });
    fs.mkdirSync(source);
    git('init', '-q', '-b', 'main');
    const { body } = await start();
    expect((await waitUntilDone(body.id)).error).toContain('no commits');
    expect(fs.readdirSync(uploads)).toEqual([]);
  });

  it('should not add it if the project was removed in the meantime', async () => {
    setSsh('sleep 0.3; for command; do :; done; exec sh -c "$command"');
    const { body } = await start();
    await removeProject(projectId);
    expect((await waitUntilDone(body.id)).error).toContain('project was removed');
    expect(fs.readdirSync(uploads)).toEqual([]);
  });

  it('should refuse invalid requests', async () => {
    expect((await start({ projectId: 'unknown' })).status).toBe(404);
    expect((await start({ projectId: undefined })).status).toBe(400);
    expect((await start({ url: undefined })).status).toBe(400);
    expect((await start({ name: 1 })).status).toBe(400);
    expect((await start({ url: source })).status).toBe(400);
    expect((await request(app).get('/clone/unknown')).status).toBe(404);
    expect((await request(app).delete('/clone/unknown')).status).toBe(404);
    expect(fs.existsSync(uploads)).toBe(false);
  });

  it('should remove unfinished clones on start', () => {
    fs.mkdirSync(path.join(uploads, 'clone-1_partial', 'repository'), { recursive: true });
    fs.mkdirSync(path.join(uploads, 'clone-2_extracted', 'repository'), { recursive: true });
    secureExistingUploads();
    expect(fs.readdirSync(uploads)).toEqual(['clone-2_extracted']);
  });

  it.each([
    ['https://github.com/owner/repo.git', 'repo'],
    [' https://github.com/owner/repo/ ', 'repo'],
    ['https://user@bitbucket.org/owner/repo.git', 'repo'],
    ['git@github.com:owner/my.repo.git', 'my.repo'],
    ['ssh://git@host:2222/group/sub/repo.git', 'repo'],
    ['host:repo', 'repo'],
  ])('should accept %s', (url, name) => {
    expect(parseCloneUrl(url)).toEqual({ url: url.trim(), name });
  });

  it.each([
    'ext::sh -c touch% /tmp/x',
    'file:///etc',
    '/etc',
    'C:\\repo',
    '--upload-pack=touch /tmp/x',
    'ssh://-oProxyCommand=x/repo',
    '-oProxyCommand=x:repo',
    'https://host/a b',
    'https://host/a\nb',
    'https://github.com',
    'https://user:secret@host/repo',
    'https://ghp_abc@github.com/owner/repo',
    'github.com/owner/repo',
  ])('should refuse %j', (url) => {
    expect(() => parseCloneUrl(url)).toThrow();
  });

  it('should explain the errors of git', () => {
    expect(getErrorMessage('fatal: could not read Username for x')).toContain('no access');
    expect(getErrorMessage('Host key verification failed.\nfatal: Could not read')).toContain(
      'accept its key'
    );
    expect(getErrorMessage('fatal: unable to access x: Could not resolve host: y')).toContain(
      'not found'
    );
    expect(getErrorMessage('Cloning\nfatal: something else\n')).toBe(
      'Git could not clone the repository: something else'
    );
    expect(getErrorMessage('')).toBe('Git could not clone the repository');
  });
});
