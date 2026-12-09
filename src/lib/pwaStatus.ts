/**
 * PWA 离线缓存状态判定与温和更新管理：
 * - 区分「单文件本地版 / 普通访问（非 HTTPS 局域网）/ 缓存准备中 / 已可离线 / 失败」
 * - 严禁静默 skipWaiting() + 自动 reload 打断正在进行的笔记编辑
 */

export type OfflineCapabilityState =
  | 'standalone_file'
  | 'standard_http'
  | 'unsupported'
  | 'caching'
  | 'ready'
  | 'failed';

export interface PwaState {
  capability: OfflineCapabilityState;
  shortLabel: string;
  detailText: string;
  updateAvailable: boolean;
  updateDismissed: boolean;
  applyingUpdate: boolean;
  errorDetail?: string;
}

export interface PwaEnvInput {
  protocol: string;
  isSecureContext: boolean;
  hasServiceWorker: boolean;
  isProd: boolean;
}

export function evaluatePwaEnvironment(env: PwaEnvInput): Pick<
  PwaState,
  'capability' | 'shortLabel' | 'detailText'
> {
  if (env.protocol === 'file:') {
    return {
      capability: 'standalone_file',
      shortLabel: '单文件本地版',
      detailText: '法典语料已内嵌于当前 HTML 文件，断网可读；AI 问答与多端同步需联网。',
    };
  }
  if (!env.protocol.startsWith('http')) {
    return {
      capability: 'unsupported',
      shortLabel: '普通访问',
      detailText: '当前协议不支持 Service Worker 离线缓存。',
    };
  }
  if (!env.isSecureContext) {
    return {
      capability: 'standard_http',
      shortLabel: '普通访问（无离线缓存）',
      detailText:
        '当前通过普通 HTTP（非 HTTPS / localhost）访问，浏览器不会启用 Service Worker 离线缓存；笔记仍保存在本机浏览器存储中。如需断网离线 PWA，请配置 HTTPS 或通过 localhost 访问。',
    };
  }
  if (!env.hasServiceWorker) {
    return {
      capability: 'unsupported',
      shortLabel: '普通访问（不支持 SW）',
      detailText: '当前浏览器环境未提供 Service Worker，离线缓存不可用。',
    };
  }
  if (!env.isProd) {
    return {
      capability: 'standard_http',
      shortLabel: '普通访问（开发模式）',
      detailText: '本地开发模式未注册 Service Worker 缓存。',
    };
  }
  return {
    capability: 'caching',
    shortLabel: '缓存准备中',
    detailText: '正在后台校验并缓存法典语料与核心页面资源…',
  };
}

type Listener = (state: PwaState) => void;

const listeners = new Set<Listener>();
let waitingWorker: ServiceWorker | null = null;
let userRequestedReload = false;
let initialized = false;

let currentState: PwaState = {
  capability: 'standard_http',
  shortLabel: '普通访问',
  detailText: '初始化访问环境检测中…',
  updateAvailable: false,
  updateDismissed: false,
  applyingUpdate: false,
};

function emit(patch: Partial<PwaState>) {
  currentState = { ...currentState, ...patch };
  for (const fn of listeners) fn(currentState);
}

export function getPwaState(): PwaState {
  return currentState;
}

export function subscribePwaState(listener: Listener): () => void {
  listeners.add(listener);
  listener(currentState);
  return () => {
    listeners.delete(listener);
  };
}

export function dismissPwaUpdate(): void {
  emit({ updateDismissed: true });
}

export function applyPendingPwaUpdate(): void {
  if (!waitingWorker) return;
  userRequestedReload = true;
  emit({ applyingUpdate: true });
  waitingWorker.postMessage({ type: 'SKIP_WAITING' });
}

export function initPwaLifecycle(isProd: boolean): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  const base = evaluatePwaEnvironment({
    protocol: window.location.protocol,
    isSecureContext: Boolean(window.isSecureContext),
    hasServiceWorker: 'serviceWorker' in navigator,
    isProd,
  });
  emit(base);

  if (base.capability !== 'caching') return;

  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (userRequestedReload && !reloaded) {
      reloaded = true;
      window.location.reload();
    }
  });

  const bindInstalling = (worker: ServiceWorker | null, hadController: boolean) => {
    if (!worker) return;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed') {
        if (hadController) {
          waitingWorker = worker;
          emit({
            capability: 'ready',
            shortLabel: '已可离线（有新版本）',
            detailText: '新版本已就绪，点击更新条后才会刷新页面；当前在办笔记已自动保存在本地。',
            updateAvailable: true,
            updateDismissed: false,
          });
        } else {
          emit({
            capability: 'ready',
            shortLabel: '已可离线',
            detailText: '法典语料与核心页面已缓存，断网仍可查阅与记笔记；AI 问答与多端同步需联网。',
          });
        }
      } else if (worker.state === 'redundant' && currentState.capability === 'caching') {
        emit({
          capability: 'failed',
          shortLabel: '离线缓存失败',
          detailText: '核心资源预缓存未完成，当前仍可联网正常访问。',
        });
      }
    });
  };

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        const hasController = Boolean(navigator.serviceWorker.controller);

        if (reg.waiting && hasController) {
          waitingWorker = reg.waiting;
          emit({
            capability: 'ready',
            shortLabel: '已可离线（有新版本）',
            detailText: '检测到待生效的新版本，保存当前工作后点击更新即可切换。',
            updateAvailable: true,
            updateDismissed: false,
          });
        } else if (reg.active) {
          emit({
            capability: 'ready',
            shortLabel: '已可离线',
            detailText: '法典语料与核心页面已缓存，断网仍可查阅与记笔记；AI 问答与多端同步需联网。',
          });
        }

        if (reg.installing) {
          bindInstalling(reg.installing, hasController);
        }

        reg.addEventListener('updatefound', () => {
          bindInstalling(reg.installing, Boolean(navigator.serviceWorker.controller));
        });

        reg.update().catch(() => {});
      })
      .catch((err) => {
        emit({
          capability: 'failed',
          shortLabel: '离线缓存失败',
          detailText: 'Service Worker 注册失败，当前按普通联网模式运行（笔记仍本地保存）。',
          errorDetail: err instanceof Error ? err.message : String(err),
        });
      });
  });
}
