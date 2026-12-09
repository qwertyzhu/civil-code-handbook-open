import type { SyncConfig } from '../types';

export type HubConnection = Pick<SyncConfig, 'serverBaseUrl' | 'hubAccessToken'>;

function normalizeHubBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/**
 * 判断当前是否处于无后端的纯静态演示托管环境（如 GitHub Pages）且用户未手动配置远端 Hub 地址。
 * 用于避免纯静态演示站首屏触发无意义的 /api/health、/api/sync、/api/events 404/405 探活请求。
 */
export function isStaticHostingWithoutExplicitHub(
  connection: Pick<HubConnection, 'serverBaseUrl'>,
  locationLike?: { protocol?: string; hostname?: string }
): boolean {
  if (normalizeHubBaseUrl(connection.serverBaseUrl)) return false;
  const loc = locationLike ?? (typeof window !== 'undefined' ? window.location : undefined);
  if (!loc) return false;
  const host = (loc.hostname || '').toLowerCase();
  if (host.endsWith('.github.io') || host === 'github.io') {
    return true;
  }
  return false;
}

export function changeHubBaseUrl<T extends HubConnection>(config: T, serverBaseUrl: string): T {
  const sameHub = normalizeHubBaseUrl(config.serverBaseUrl) === normalizeHubBaseUrl(serverBaseUrl);
  return { ...config, serverBaseUrl, hubAccessToken: sameHub ? config.hubAccessToken : '' };
}

export function hubUrl({ serverBaseUrl }: HubConnection, path: string): string {
  const trimmed = normalizeHubBaseUrl(serverBaseUrl);
  if (trimmed) return `${trimmed}${path}`;
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    return `http://127.0.0.1:3721${path}`;
  }
  return path;
}

export function hubFetch(connection: HubConnection, path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  const token = connection.hubAccessToken.trim();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return fetch(hubUrl(connection, path), { ...init, headers, redirect: 'error' });
}

export function hubEventsUrl(connection: HubConnection, path: string): string {
  const url = hubUrl(connection, path);
  const token = connection.hubAccessToken.trim();
  return token ? `${url}?${new URLSearchParams({ token })}` : url;
}
