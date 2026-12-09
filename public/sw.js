const BUILD = { version: 'dev', assets: [] };
const CACHE_PREFIX = 'civil-code-handbook-';
const CACHE_NAME = CACHE_PREFIX + BUILD.version;
const CORE_ASSETS = Array.from(new Set([
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './data/corpus.json?v=20261209-open-v101',
  ...BUILD.assets,
]));

function getNormalizedMime(res) {
  const raw = res && res.headers && typeof res.headers.get === 'function'
    ? res.headers.get('content-type') || ''
    : '';
  return String(raw).toLowerCase().split(';')[0].trim();
}

function getPathname(urlStr) {
  try {
    return new URL(urlStr, self.location.href).pathname.toLowerCase();
  } catch {
    return '';
  }
}

function hasExpectedMime(urlStr, res) {
  const pathname = getPathname(urlStr);
  const mime = getNormalizedMime(res);
  if (pathname.endsWith('.json')) {
    return mime === 'application/json' || mime.endsWith('+json');
  }
  if (pathname.endsWith('.webmanifest')) {
    return mime === 'application/manifest+json' || mime === 'application/json' || mime.endsWith('+json');
  }
  if (pathname.endsWith('.js') || pathname.endsWith('.mjs')) {
    return mime.includes('javascript');
  }
  if (pathname.endsWith('.css')) {
    return mime === 'text/css';
  }
  if (pathname.endsWith('.svg')) {
    return mime === 'image/svg+xml';
  }
  if (/\.(png|jpe?g|webp|gif|ico)$/.test(pathname)) {
    return mime.startsWith('image/');
  }
  if (/\.(woff2?|ttf|otf|eot)$/.test(pathname)) {
    return mime.startsWith('font/') || mime === 'application/octet-stream' || mime.startsWith('application/font');
  }
  if (pathname.endsWith('/') || pathname.endsWith('.html') || pathname.endsWith('.htm')) {
    return mime === 'text/html';
  }
  return mime !== '' && mime !== 'text/html';
}

async function validateCacheableResponse(urlStr, res) {
  if (!res || !res.ok || !(res.status >= 200 && res.status < 300)) {
    return { ok: false, reason: `HTTP ${res ? res.status : 'network'}` };
  }
  if (!hasExpectedMime(urlStr, res)) {
    return { ok: false, reason: `unexpected MIME "${getNormalizedMime(res) || 'missing'}"` };
  }
  const pathname = getPathname(urlStr);
  if (pathname.endsWith('/corpus.json') || pathname === '/corpus.json') {
    try {
      const data = await res.clone().json();
      const valid =
        data &&
        typeof data === 'object' &&
        typeof data.version === 'string' &&
        data.version.trim().length > 0 &&
        Array.isArray(data.articles) &&
        data.articles.length > 0 &&
        Array.isArray(data.companionDocs);
      if (!valid) {
        return { ok: false, reason: 'invalid corpus.json schema' };
      }
    } catch {
      return { ok: false, reason: 'unparseable corpus.json' };
    }
  }
  return { ok: true, reason: '' };
}

async function precacheStrictly(cache) {
  for (const url of CORE_ASSETS) {
    const req = new Request(url, { cache: 'reload' });
    const res = await fetch(req);
    const check = await validateCacheableResponse(url, res);
    if (!check.ok) {
      throw new Error(`Precache failed for ${url}: ${check.reason}`);
    }
    await cache.put(req, res);
  }
}

async function installPrecacheAtomically() {
  const cache = await caches.open(CACHE_NAME);
  try {
    await precacheStrictly(cache);
  } catch (err) {
    await caches.delete(CACHE_NAME);
    throw err;
  }
}

// 禁止在 install 阶段自动 skipWaiting()，避免用户正在编辑笔记时被静默接管刷新；
// 仅在页面明确发来 { type: 'SKIP_WAITING' }（用户点击更新提示）时切换。
self.addEventListener('install', (event) => {
  event.waitUntil(installPrecacheAtomically());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // 严禁缓存 API 接口、非 GET 请求或跨域请求
  if (
    event.request.method !== 'GET' ||
    url.origin !== self.location.origin ||
    url.pathname.includes('/api/')
  ) {
    return;
  }

  const isHtmlNav =
    event.request.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname.endsWith('.html');

  if (isHtmlNav) {
    // HTML 入口采用 Network-First（仅缓存 2xx text/html 响应，断网回退缓存）
    event.respondWith(
      fetch(event.request)
        .then(async (res) => {
          if (res && res.type === 'basic') {
            const check = await validateCacheableResponse(event.request.url, res);
            if (check.ok) {
              const clone = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
            }
          }
          return res;
        })
        .catch(() => caches.match(event.request).then((c) => c || caches.match('./index.html')))
    );
    return;
  }

  // 静态指纹资源与法典语料包采用 Cache-First + 后台静默更新（严格校验 MIME 与 corpus schema）
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkFetch = fetch(event.request)
        .then(async (res) => {
          if (res && res.type === 'basic') {
            const check = await validateCacheableResponse(event.request.url, res);
            if (check.ok) {
              const clone = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
            } else if (cached) {
              return cached;
            }
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
