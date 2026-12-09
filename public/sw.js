const BUILD = { version: 'dev', assets: [] };
const CACHE_PREFIX = 'civil-code-handbook-';
const CACHE_NAME = CACHE_PREFIX + BUILD.version;
const CORE_ASSETS = Array.from(new Set([
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './data/corpus.json?v=20261209-pan-civil-v3',
  ...BUILD.assets,
]));

async function precacheStrictly(cache) {
  for (const url of CORE_ASSETS) {
    const req = new Request(url, { cache: 'reload' });
    const res = await fetch(req);
    if (!res || !res.ok || res.status < 200 || res.status >= 300) {
      throw new Error(`Precache failed for ${url}: HTTP ${res ? res.status : 'network'}`);
    }
    await cache.put(req, res);
  }
}

// 禁止在 install 阶段自动 skipWaiting()，避免用户正在编辑笔记时被静默接管刷新；
// 仅在页面明确发来 { type: 'SKIP_WAITING' }（用户点击更新提示）时切换。
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => precacheStrictly(cache)));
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
    // HTML 入口采用 Network-First（仅缓存 2xx 正常响应，断网回退缓存）
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res && res.ok && res.status >= 200 && res.status < 300 && res.type === 'basic') {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return res;
        })
        .catch(() => caches.match(event.request).then((c) => c || caches.match('./index.html')))
    );
    return;
  }

  // 静态指纹资源与法典语料包采用 Cache-First + 后台静默更新（仅缓存 2xx 同源响应）
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkFetch = fetch(event.request)
        .then((res) => {
          if (res && res.ok && res.status >= 200 && res.status < 300 && res.type === 'basic') {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
