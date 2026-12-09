import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const DEFAULT_WEBDAV_URL = 'https://dav.jianguoyun.com/dav';
export const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';

export function normalizeHttpBase(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        /[?#]/.test(url.href.slice(url.origin.length))) {
      return null;
    }
    return url.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function resolveWebdavBase(requested, configured, allowlist) {
  const defaultBase = normalizeHttpBase(configured || DEFAULT_WEBDAV_URL);
  const base = requested ? normalizeHttpBase(requested) : defaultBase;
  const allowed = [defaultBase, ...(allowlist || '').split(',').map(normalizeHttpBase)];
  return base && allowed.includes(base) ? base : null;
}

export function isInsideDirectory(root, target) {
  const relative = path.relative(root, target);
  return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
}

export function resolveBackupDirectory(root, requested) {
  if (typeof requested !== 'string' || !requested.trim() || requested.includes('\0') ||
      requested.split(/[\\/]/).includes('..')) return null;
  const expanded = requested.startsWith('~/') ? path.join(os.homedir(), requested.slice(2)) : requested;
  const target = path.resolve(root, expanded);
  if (!isInsideDirectory(root, target)) return null;

  fs.mkdirSync(root, { recursive: true });
  let current = fs.realpathSync(root);
  const relative = path.relative(root, target);
  for (const component of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, component);
    const entry = fs.lstatSync(current, { throwIfNoEntry: false });
    if (entry && !entry.isDirectory()) return null;
    if (!entry) fs.mkdirSync(current);
  }
  return current;
}

export function writeBackupFile(target, content) {
  const tmp = fs.mkdtempSync(path.join(path.dirname(target), '.civil-backup-'));
  const file = path.join(tmp, 'backup');
  try {
    fs.writeFileSync(file, content, 'utf8');
    fs.renameSync(file, target);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
