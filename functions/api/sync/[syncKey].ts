// Cloudflare Pages Functions 零成本边缘同步接口 (自动兼容前端 /api/sync/:syncKey 协议)
import { prepareSnapshotUpdate } from '../../../server/syncSnapshots.mjs';
import { allowedCorsOrigin, hasHubAccess } from '../../../server/hubAccess.mjs';

interface WorkspaceRow {
  snapshot_json: string;
  updated_at: number;
}

interface Env {
  HUB_ACCESS_TOKEN?: string;
  CORS_ORIGINS?: string;
  DB: {
    prepare(query: string): {
      bind(...values: unknown[]): {
        first<T = Record<string, unknown>>(): Promise<T | null>;
        run(): Promise<{ meta: { changes: number } }>;
      };
    };
  };
}

interface Context {
  request: Request;
  params: { syncKey: string };
  env: Env;
}

function corsHeaders({ request, env }: Context) {
  const headers = new Headers({ Vary: 'Origin', 'Cache-Control': 'no-store' });
  const origin = allowedCorsOrigin(request.headers.get('Origin'), new URL(request.url).origin, env.CORS_ORIGINS);
  if (origin) headers.set('Access-Control-Allow-Origin', origin);
  return headers;
}

function withHubAccess(handler: (context: Context) => Promise<Response>) {
  return async (context: Context) => {
    const headers = corsHeaders(context);
    if (!hasHubAccess(context.env.HUB_ACCESS_TOKEN, context.request.headers.get('Authorization'))) {
      headers.set('WWW-Authenticate', 'Bearer');
      return Response.json({ ok: false, error: 'Hub access token required' }, { status: 401, headers });
    }
    const response = await handler(context);
    headers.forEach((value, key) => response.headers.set(key, value));
    return response;
  };
}

export const onRequestOptions = (context: Context) => {
  const headers = corsHeaders(context);
  if (!headers.has('Access-Control-Allow-Origin')) return new Response(null, { status: 403, headers });
  headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Device-Id');
  return new Response(null, { status: 204, headers });
};

function getWorkspace(db: Env['DB'], syncKey: string) {
  return db.prepare('SELECT snapshot_json, updated_at FROM sync_workspaces WHERE sync_key = ?')
    .bind(syncKey)
    .first<WorkspaceRow>();
}

export const onRequestGet = withHubAccess(async (context) => {
  const syncKey = String(context.params.syncKey || 'default').slice(0, 80);
  const row = await getWorkspace(context.env.DB, syncKey);

  if (!row) {
    return Response.json({ ok: true, snapshot: null });
  }
  return Response.json({
    ok: true,
    snapshot: JSON.parse(row.snapshot_json),
    updatedAt: row.updated_at,
  });
});

export const onRequestPost = withHubAccess(async (context) => {
  const syncKey = String(context.params.syncKey || 'default').slice(0, 80);
  const body = await context.request.json().catch(() => null) as { snapshot?: unknown; noteBases?: unknown } | null;
  const incoming = body?.snapshot;
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
    return Response.json({ ok: false, error: 'Invalid snapshot payload' }, { status: 400 });
  }
  const db = context.env.DB;
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await getWorkspace(db, syncKey);
    const { changed, snapshot, updatedAt } = prepareSnapshotUpdate(row, syncKey, incoming, undefined, body?.noteBases);
    if (!changed) return Response.json({ ok: true, snapshot, updatedAt });

    const json = JSON.stringify(snapshot);
    const result = await (row
      ? db.prepare(`UPDATE sync_workspaces SET snapshot_json = ?, updated_at = ?
                    WHERE sync_key = ? AND snapshot_json = ? AND updated_at = ?`)
          .bind(json, updatedAt, syncKey, row.snapshot_json, row.updated_at)
      : db.prepare(`INSERT INTO sync_workspaces (sync_key, snapshot_json, updated_at)
                    VALUES (?, ?, ?) ON CONFLICT(sync_key) DO NOTHING`)
          .bind(syncKey, json, updatedAt)
    ).run();
    if (result.meta.changes > 0) return Response.json({ ok: true, snapshot, updatedAt });
  }
  return Response.json({ ok: false, error: 'Workspace changed during sync; please retry' }, { status: 503 });
});
