import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

async function listen(handler?: RequestListener) {
  const server = createServer(handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function withHub(
  env: Record<string, string>,
  run: (ctx: { url: string; dir: string; stderr: () => string }) => Promise<void>
) {
  const reservation = await listen();
  await reservation.close();
  const { port, url } = reservation;
  const dir = mkdtempSync(join(tmpdir(), 'civil-hub-test-'));
  const child = spawn(process.execPath, ['server/index.mjs'], {
    env: {
      ...process.env,
      PORT: String(port), STORAGE_DIR: dir, BACKUP_DIR: '', HUB_ACCESS_TOKEN: '',
      CORS_ORIGINS: '', AI_BASE_URL: '', AI_PROVIDER: '', AI_API_KEY: '', WEBDAV_URL: '', WEBDAV_ALLOWLIST: '',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(child, 'exit');
  let errors = '';
  child.stderr.on('data', (chunk) => { errors += chunk; });
  try {
    let log = '';
    for await (const chunk of child.stdout) {
      log += chunk;
      if (log.includes(`http://localhost:${port}`)) break;
    }
    expect(log).toContain(`http://localhost:${port}`);
    await run({ dir, url, stderr: () => errors });
  } finally {
    child.kill();
    await exited;
    rmSync(dir, { recursive: true, force: true });
  }
}

function post(url: string, body: unknown) {
  return fetch(url, {
    method: 'POST', signal: AbortSignal.timeout(2000),
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

describe('hub access and CORS', () => {
  it('requires the token across API routes and accepts a query token only for SSE', async () => {
    await withHub({ HUB_ACCESS_TOKEN: 'fixture-token' }, async ({ url }) => {
      for (const [method, route] of [
        ['GET', '/api/health'], ['GET', '/api/sync/study'],
        ['POST', '/api/sync/study'], ['GET', '/api/events/study'],
        ['GET', '/api/ai/providers'], ['POST', '/api/ai/chat'], ['POST', '/api/ai/config'],
        ['GET', '/api/notion/config'], ['GET', '/api/backup/cloud-dirs'],
        ['POST', '/api/backup/local-dir'], ['POST', '/api/backup/webdav'],
      ]) {
        const response = await fetch(url + route, { method, signal: AbortSignal.timeout(2000) });
        expect(response.status, route).toBe(401);
        expect(response.headers.get('WWW-Authenticate')).toBe('Bearer');
      }
      expect((await fetch(url + '/api/health?token=fixture-token')).status).toBe(401);
      expect((await fetch(url + '/api/sync/study', { headers: { Authorization: 'Bearer wrong-token' } })).status)
        .toBe(401);
      const headers = { Authorization: 'Bearer fixture-token' };
      expect((await fetch(url + '/api/sync/study', { headers })).status).toBe(200);
      const stream = await fetch(url + '/api/events/study?token=fixture-token', {
        signal: AbortSignal.timeout(2000),
      });
      expect(stream.status).toBe(200);
      expect(stream.headers.get('Cache-Control')).toContain('no-store');
      await stream.body?.cancel();
    });
  });

  it('keeps open LAN access and defaults to same-origin and file-origin CORS', async () => {
    await withHub({}, async ({ url, stderr }) => {
      const same = await fetch(url + '/api/health', { headers: { Origin: url } });
      expect(same.status).toBe(200);
      expect(same.headers.get('Access-Control-Allow-Origin')).toBe(url);
      const cross = await fetch(url + '/api/health', { headers: { Origin: 'https://other.example' } });
      expect(cross.headers.get('Access-Control-Allow-Origin')).toBeNull();
      const endpoint = url + '/api/sync/study';
      const preflight = await fetch(endpoint, {
        method: 'OPTIONS',
        headers: { Origin: 'null', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
      });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('null');
      const sync = await fetch(endpoint, {
        method: 'POST', headers: { Origin: 'null', 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot: {} }),
      });
      expect(sync.status).toBe(200);
      expect(sync.headers.get('Access-Control-Allow-Origin')).toBe('null');
      expect(stderr()).toContain('未设置 HUB_ACCESS_TOKEN');
    });
  });

  it('accepts configured origins including authenticated request preflights', async () => {
    await withHub({
      HUB_ACCESS_TOKEN: 'fixture-token', CORS_ORIGINS: 'https://allowed.example, https://other.example',
    }, async ({ url }) => {
      const origin = 'https://other.example';
      const options = await fetch(url + '/api/sync/study', {
        method: 'OPTIONS',
        headers: {
          Origin: origin, 'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization,content-type',
        },
      });
      expect(options.status).toBe(204);
      expect(options.headers.get('Access-Control-Allow-Origin')).toBe(origin);
      expect(options.headers.get('Access-Control-Allow-Headers')).toContain('authorization');
      const denied = await fetch(url + '/api/health', {
        headers: { Origin: 'https://not-listed.example', Authorization: 'Bearer fixture-token' },
      });
      expect(denied.headers.get('Access-Control-Allow-Origin')).toBeNull();
    });
  });
});

it('only sends the server AI key to its configured upstream, with no redirects or key disclosure', async () => {
  const received: { path: string; keyKind: string }[] = [];
  const upstream = await listen((req, res) => {
    const auth = req.headers.authorization ?? req.headers['x-api-key'];
    const keyKind = auth === 'Bearer fixture-server-key' ? 'server'
      : auth === 'Bearer fixture-client-key' ? 'client' : auth === undefined ? 'none' : 'unexpected';
    received.push({ path: req.url || '', keyKind });
    if (req.url === '/trusted/chat/completions') {
      res.writeHead(302, { Location: '/redirected/chat/completions' }).end();
    } else if (req.url?.endsWith('/api/chat')) {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
        .end('{"message":{"content":"fixture-ollama-answer"},"done":true}\n');
    } else {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' }).end('data: [DONE]\n\n');
    }
  });
  try {
    await withHub({
      AI_PROVIDER: 'custom', AI_BASE_URL: upstream.url + '/trusted', AI_API_KEY: 'fixture-server-key',
    }, async ({ url }) => {
      const chat = url + '/api/ai/chat';
      const different = upstream.url + '/different';
      const keyless = await post(chat, { baseUrl: different });
      expect(keyless.status).toBe(200);
      await keyless.text();
      const masked = await post(chat, { provider: 'anthropic', baseUrl: different, apiKey: '****' });
      expect(masked.status).toBe(200);
      await masked.text();
      const ollama = await post(chat, { provider: 'ollama', baseUrl: upstream.url, model: 'qwen3.5:latest' });
      expect(ollama.status).toBe(200);
      expect(await ollama.text()).toContain('fixture-ollama-answer');

      const trusted = await post(chat, { baseUrl: upstream.url + '/trusted/' });
      await trusted.text();
      const userProvided = await post(chat, { baseUrl: different, apiKey: 'fixture-client-key' });
      expect(userProvided.status).toBe(200);
      await userProvided.text();
      expect(received).toEqual([
        { path: '/different/chat/completions', keyKind: 'none' },
        { path: '/different/v1/messages', keyKind: 'none' },
        { path: '/api/chat', keyKind: 'none' },
        { path: '/trusted/chat/completions', keyKind: 'server' },
        { path: '/different/chat/completions', keyKind: 'client' },
      ]);

      const initial = await (await fetch(url + '/api/ai/providers')).json();
      const sameConfig = await (await post(url + '/api/ai/config', { baseUrl: upstream.url + '/trusted/' })).json();
      for (const result of [initial, sameConfig]) {
        expect(result.hubAiConfig).toMatchObject({ maskedKey: '****', hasServerKey: true });
        expect(result.hubAiConfig).not.toHaveProperty('apiKey');
      }
      const changed = await (await post(url + '/api/ai/config', { baseUrl: different, apiKey: '****' })).json();
      expect(changed.hubAiConfig.hasServerKey).toBe(false);
      expect(await (await post(chat, {})).text()).toContain('尚未配置');
      expect(received).toHaveLength(5);
    });
  } finally {
    await upstream.close();
  }
});

it('does not attach the configured AI key when Ollama rewrites the same configured base to another endpoint', async () => {
  const received: { path: string; authenticated: boolean }[] = [];
  const upstream = await listen((req, res) => {
    received.push({ path: req.url || '', authenticated: req.headers.authorization === 'Bearer fixture-server-key' });
    res.end();
  });
  try {
    const baseUrl = upstream.url + '/model/v1';
    await withHub({ AI_PROVIDER: 'custom', AI_BASE_URL: baseUrl, AI_API_KEY: 'fixture-server-key' }, async ({ url }) => {
      const chat = url + '/api/ai/chat';
      await (await post(chat, { baseUrl, provider: 'ollama' })).text();
      await (await post(chat, { baseUrl, provider: 'custom' })).text();
      expect(received).toEqual([
        { path: '/model/api/chat', authenticated: false },
        { path: '/model/v1/chat/completions', authenticated: true },
      ]);
    });
  } finally {
    await upstream.close();
  }
});

it('restricts local backups to the configured root and never follows a linked directory', async () => {
  const root = mkdtempSync(join(tmpdir(), 'civil-backups-test-'));
  const outside = mkdtempSync(join(tmpdir(), 'civil-outside-test-'));
  try {
    symlinkSync(outside, join(root, 'linked'), 'junction');
    await withHub({ BACKUP_DIR: root }, async ({ url }) => {
      const endpoint = url + '/api/backup/local-dir';
      const backup = (targetDir: string) => post(endpoint, { targetDir, snapshotJson: '{"notes":{}}' });
      const accepted = await backup('daily');
      expect(accepted.status).toBe(200);
      expect(readFileSync(join(root, 'daily', 'civil_code_sync_latest.json'), 'utf8')).toBe('{"notes":{}}');
      for (const dir of ['', outside, '../outside', 'linked']) {
        expect((await backup(dir)).status).toBe(400);
      }
      const listing = await (await fetch(url + '/api/backup/cloud-dirs')).json();
      expect(listing.dirs.map((item: { path: string }) => item.path)).toContain(root);
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

it('only sends WebDAV requests to exact configured or allowlisted destinations', async () => {
  const requested: string[] = [];
  const upstream = await listen((req, res) => {
    requested.push(req.url || '');
    res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"notes":{}}');
  });
  try {
    await withHub({
      WEBDAV_URL: upstream.url + '/default', WEBDAV_ALLOWLIST: upstream.url + '/team',
    }, async ({ url }) => {
      const pull = (webdavUrl?: string) => post(url + '/api/backup/webdav', {
        action: 'pull', webdavUrl, username: 'fixture', password: 'fixture',
      });
      expect((await pull()).status).toBe(200);
      expect((await pull(upstream.url + '/team/')).status).toBe(200);
      expect((await pull(upstream.url + '/unlisted')).status).toBe(400);
      expect(requested).toEqual([
        '/default/CivilCodeHandbook/civil_code_sync_latest.json',
        '/team/CivilCodeHandbook/civil_code_sync_latest.json',
      ]);
    });
  } finally {
    await upstream.close();
  }
});

it('returns 404 for missing static assets instead of falling back to 200 text/html', async () => {
  const distDir = mkdtempSync(join(tmpdir(), 'civil-dist-test-'));
  mkdirSync(join(distDir, 'assets'), { recursive: true });
  writeFileSync(join(distDir, 'index.html'), '<!doctype html><title>Handbook</title>');
  try {
    await withHub({ DIST_DIR: distDir }, async ({ url }) => {
      const missingCorpus = await fetch(url + '/data/corpus.json?v=test');
      expect(missingCorpus.status).toBe(404);
      expect(missingCorpus.headers.get('content-type')).not.toContain('text/html');

      const missingJs = await fetch(url + '/assets/missing-chunk.js');
      expect(missingJs.status).toBe(404);

      const missingJsonAccept = await fetch(url + '/some-non-html-endpoint', {
        headers: { Accept: 'application/json' },
      });
      expect(missingJsonAccept.status).toBe(404);

      const spaNav = await fetch(url + '/article/585', {
        headers: { Accept: 'text/html,application/xhtml+xml' },
      });
      expect(spaNav.status).toBe(200);
      expect(spaNav.headers.get('content-type')).toContain('text/html');
    });
  } finally {
    rmSync(distDir, { recursive: true, force: true });
  }
});
