import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localOnly } from '../localOnly';

describe('localOnly', () => {
  const app = express();
  app.use(localOnly);
  app.use((_req, res) => {
    res.send('ok');
  });

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([
    { Host: 'localhost:3001' },
    { Host: 'LOCALHOST' },
    { Host: '[::1]:3001' },
    { Host: 'localhost:3001', Origin: 'http://localhost:5173' },
    { Host: 'localhost:3001', Origin: 'http://127.0.0.1:8080', 'Sec-Fetch-Site': 'cross-site' },
    { Host: 'localhost:3001', 'Sec-Fetch-Site': 'same-site' },
  ])('should allow %o', async (headers) => {
    await request(app).post('/').set(headers).expect(200);
  });

  it.each([
    { Host: 'localhost:3001', Origin: 'https://evil.example' },
    { Host: 'localhost:3001', Origin: 'http://localhost.evil.example' },
    { Host: 'localhost:3001', Origin: 'null' },
    { Host: 'localhost:3001', 'Sec-Fetch-Site': 'cross-site' },
    { Host: 'evil.example:3001' },
    { Host: 'evil.example:3001', Origin: 'http://evil.example:3001' },
    { Host: '' },
  ])('should refuse %o', async (headers) => {
    await request(app).post('/').set(headers).expect(403);
  });

  it('should allow the hosts in ALLOWED_HOSTS', async () => {
    vi.stubEnv('ALLOWED_HOSTS', 'nas.local, 192.168.1.5');

    const get = (host: string) =>
      request(app)
        .get('/')
        .set({ Host: host, Origin: `http://${host}` });
    await get('nas.local:5173').expect(200);
    await get('192.168.1.5').expect(200);
    await get('other.local').expect(403);
  });
});
