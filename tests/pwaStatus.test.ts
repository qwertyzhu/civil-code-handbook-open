import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluatePwaEnvironment } from '../src/lib/pwaStatus';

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
});
