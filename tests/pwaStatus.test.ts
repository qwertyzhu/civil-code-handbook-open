import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { evaluatePwaEnvironment } from '../src/lib/pwaStatus';

type MockSwHarness = {
  listeners: Record<string, (ev: any) => void>;
  cacheStore: Map<string, Map<string, Response>>;
};

function loadServiceWorkerInSandbox(
  fetchImpl: (req: Request) => Promise<Response>,
  initialCaches: Record<string, Record<string, Response>> = {}
): MockSwHarness {
  const swSrc = fs.readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf8');
  const listeners: Record<string, (ev: any) => void> = {};
  const cacheStore = new Map<string, Map<string, Response>>();
  for (const [name, entries] of Object.entries(initialCaches)) {
    cacheStore.set(name, new Map(Object.entries(entries)));
  }

  const cachesMock = {
    async open(name: string) {
      let bucket = cacheStore.get(name);
      if (!bucket) {
        bucket = new Map<string, Response>();
        cacheStore.set(name, bucket);
      }
      return {
        async put(req: Request | string, res: Response) {
          const key = typeof req === 'string' ? req : req.url;
          bucket!.set(key, res);
        },
        async match(req: Request | string) {
          const key = typeof req === 'string' ? req : req.url;
          return bucket!.get(key);
        },
      };
    },
    async delete(name: string) {
      return cacheStore.delete(name);
    },
    async keys() {
      return Array.from(cacheStore.keys());
    },
    async match(req: Request | string) {
      const key = typeof req === 'string' ? req : req.url;
      for (const bucket of cacheStore.values()) {
        if (bucket.has(key)) return bucket.get(key);
      }
      return undefined;
    },
  };

  class BaseAwareRequest {
    url: string;
    method: string;
    cache?: string;
    mode?: string;
    constructor(input: string, init?: { method?: string; cache?: string; mode?: string }) {
      this.url = new URL(input, 'https://example.test/handbook/').href;
      this.method = init?.method || 'GET';
      this.cache = init?.cache;
      this.mode = init?.mode;
    }
  }

  const selfObj: any = {
    location: new URL('https://example.test/handbook/sw.js'),
    addEventListener(type: string, fn: (ev: any) => void) {
      listeners[type] = fn;
    },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };

  vm.runInNewContext(swSrc, {
    self: selfObj,
    caches: cachesMock,
    fetch: fetchImpl,
    Request: BaseAwareRequest,
    URL,
    Promise,
    Set,
    Array,
    Error,
  });

  return { listeners, cacheStore };
}

function makeResponse(body: string, status: number, contentType: string): Response {
  const res = new Response(body, { status, headers: { 'Content-Type': contentType } });
  Object.defineProperty(res, 'type', { value: 'basic', configurable: true });
  return res;
}

function validAssetFetch(corpusOverride?: () => Response) {
  return async (req: Request): Promise<Response> => {
    const pathname = new URL(req.url).pathname;
    if (pathname.endsWith('/corpus.json')) {
      return corpusOverride
        ? corpusOverride()
        : makeResponse(
            JSON.stringify({ version: '2026.12.09-open-v1.0.1', articles: [{ articleNo: 1 }], companionDocs: [] }),
            200,
            'application/json; charset=utf-8'
          );
    }
    if (pathname.endsWith('.webmanifest')) {
      return makeResponse('{"name":"test"}', 200, 'application/manifest+json');
    }
    if (pathname.endsWith('.svg')) {
      return makeResponse('<svg/>', 200, 'image/svg+xml');
    }
    return makeResponse('<!doctype html><html></html>', 200, 'text/html; charset=utf-8');
  };
}

describe('PWA environment status & non-interruptive Service Worker (#8)', () => {
  it('accurately classifies file://, insecure LAN HTTP, unsupported SW, dev mode, and secure prod', () => {
    expect(
      evaluatePwaEnvironment({
        protocol: 'file:',
        isSecureContext: false,
        hasServiceWorker: false,
        isProd: true,
      }).capability
    ).toBe('standalone_file');

    const lanHttp = evaluatePwaEnvironment({
      protocol: 'http:',
      isSecureContext: false,
      hasServiceWorker: true,
      isProd: true,
    });
    expect(lanHttp.capability).toBe('standard_http');
    expect(lanHttp.shortLabel).toContain('普通访问');

    expect(
      evaluatePwaEnvironment({
        protocol: 'https:',
        isSecureContext: true,
        hasServiceWorker: false,
        isProd: true,
      }).capability
    ).toBe('unsupported');

    expect(
      evaluatePwaEnvironment({
        protocol: 'https:',
        isSecureContext: true,
        hasServiceWorker: true,
        isProd: false,
      }).capability
    ).toBe('standard_http');

    expect(
      evaluatePwaEnvironment({
        protocol: 'https:',
        isSecureContext: true,
        hasServiceWorker: true,
        isProd: true,
      }).capability
    ).toBe('caching');
  });

  it('never calls skipWaiting() during install and requires explicit SKIP_WAITING message', () => {
    const swSrc = fs.readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf8');
    const installBlock = swSrc.match(
      /addEventListener\('install'[\s\S]*?\}\);/
    )?.[0];
    expect(installBlock).toBeTruthy();
    expect(installBlock).not.toContain('skipWaiting');
    expect(swSrc).toContain("event.data.type === 'SKIP_WAITING'");
    expect(swSrc).toContain("url.pathname.includes('/api/')");
    expect(swSrc).toContain('res.status >= 200 && res.status < 300');

    // 验证 sw.js 与 App.tsx 使用同一 corpus.json 版本指纹
    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const swCorpus = swSrc.match(/corpus\.json\?v=([a-zA-Z0-9_-]+)/)?.[1];
    const appCorpus = appSrc.match(/corpus\.json\?v=([a-zA-Z0-9_-]+)/)?.[1];
    expect(swCorpus).toBeTruthy();
    expect(swCorpus).toBe(appCorpus);
  });

  it('rejects install and cleans partial cache on 404 corpus without polluting prior cache', async () => {
    const prior = makeResponse('{"version":"prev","articles":[{}],"companionDocs":[]}', 200, 'application/json');
    const { listeners, cacheStore } = loadServiceWorkerInSandbox(
      validAssetFetch(() => makeResponse('Not Found', 404, 'text/plain')),
      { 'civil-code-handbook-prev': { 'https://example.test/handbook/data/corpus.json': prior } }
    );
    let waitPromise: Promise<unknown> = Promise.resolve();
    listeners.install({ waitUntil: (p: Promise<unknown>) => { waitPromise = p; } });
    await expect(waitPromise).rejects.toThrow(/HTTP 404/);
    expect(cacheStore.has('civil-code-handbook-dev')).toBe(false);
    expect(cacheStore.has('civil-code-handbook-prev')).toBe(true);
  });

  it('rejects install when corpus returns fake 200 text/html SPA fallback', async () => {
    const { listeners, cacheStore } = loadServiceWorkerInSandbox(
      validAssetFetch(() => makeResponse('<!doctype html><title>SPA</title>', 200, 'text/html; charset=utf-8'))
    );
    let waitPromise: Promise<unknown> = Promise.resolve();
    listeners.install({ waitUntil: (p: Promise<unknown>) => { waitPromise = p; } });
    await expect(waitPromise).rejects.toThrow(/unexpected MIME/);
    expect(cacheStore.has('civil-code-handbook-dev')).toBe(false);
  });

  it('rejects install when corpus.json has invalid schema and succeeds with valid payload', async () => {
    const bad = loadServiceWorkerInSandbox(
      validAssetFetch(() => makeResponse('{"foo":"bar"}', 200, 'application/json'))
    );
    let badWait: Promise<unknown> = Promise.resolve();
    bad.listeners.install({ waitUntil: (p: Promise<unknown>) => { badWait = p; } });
    await expect(badWait).rejects.toThrow(/invalid corpus\.json schema/);
    expect(bad.cacheStore.has('civil-code-handbook-dev')).toBe(false);

    const good = loadServiceWorkerInSandbox(validAssetFetch());
    let goodWait: Promise<unknown> = Promise.resolve();
    good.listeners.install({ waitUntil: (p: Promise<unknown>) => { goodWait = p; } });
    await expect(goodWait).resolves.toBeUndefined();
    expect(good.cacheStore.get('civil-code-handbook-dev')?.size).toBeGreaterThanOrEqual(4);
  });
});
