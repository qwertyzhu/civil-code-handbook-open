import { afterEach, expect, it, vi } from 'vitest';
import { loadBackupTargetsConfig, saveBackupTargetsConfig } from '../src/lib/syncEngine';

afterEach(() => vi.unstubAllGlobals());

it('preserves an explicitly blank WebDAV URL when reopening backup settings', () => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
  const config = loadBackupTargetsConfig();
  expect(config.webdavUrl).toBe('');
  saveBackupTargetsConfig({ ...config, webdavUrl: '' });
  expect(loadBackupTargetsConfig().webdavUrl).toBe('');
  saveBackupTargetsConfig({ ...config, webdavUrl: 'https://dav.example/team' });
  expect(loadBackupTargetsConfig().webdavUrl).toBe('https://dav.example/team');
});
