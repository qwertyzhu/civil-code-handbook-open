import type { SyncConfig } from '../types';

export type HubConnection = Pick<SyncConfig, 'serverBaseUrl' | 'hubAccessToken'>;

function normalizeHubBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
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
