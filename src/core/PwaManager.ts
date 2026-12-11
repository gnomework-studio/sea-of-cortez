/// <reference types="vite/client" />

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export const CACHE_PREFIX = 'sea-of-cortez-';
export const APP_ID_MARKER = '<meta name="app-id" content="sea-of-cortez">';

export interface SwCacheInfo {
  buildVersion: string;
  buildCacheHash: string;
  activeSwHash: string | null;
  cacheVerified: boolean;
}

/**
 * Pure validation predicate matching the generated Service Worker's navigation refresh check:
 * rejects failed responses, redirects (e.g. captive portals), and HTML missing the app-id marker.
 */
export function isValidNavigationResponse(
  resp: { ok: boolean; redirected: boolean } | null | undefined,
  html: string,
  marker: string = APP_ID_MARKER,
): boolean {
  if (!resp || !resp.ok || resp.redirected) return false;
  return html.includes(marker);
}

export function getBuildVersion(): string {
  return typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.1.0';
}

export function getBuildCacheHash(): string {
  if (import.meta.env?.DEV) return 'dev';
  return typeof __SW_CACHE_HASH__ === 'string' ? __SW_CACHE_HASH__ : 'dev';
}

export interface PwaListeners {
  onInstallAvailabilityChange?: (available: boolean) => void;
  onOfflineReady?: () => void;
  onUpdateReady?: () => void;
  onPersistentStorageResult?: (persisted: boolean) => void;
}

export class PwaManager {
  private deferredPrompt: BeforeInstallPromptEvent | null = null;
  private listeners: PwaListeners;
  private installed = false;

  constructor(listeners: PwaListeners = {}) {
    this.listeners = listeners;
    if (typeof window === 'undefined') return;

    this.installed =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredPrompt = e as BeforeInstallPromptEvent;
      this.listeners.onInstallAvailabilityChange?.(true);
    });

    window.addEventListener('appinstalled', () => {
      this.installed = true;
      this.deferredPrompt = null;
      this.listeners.onInstallAvailabilityChange?.(false);
    });
  }

  canInstall(): boolean {
    return !this.installed && this.deferredPrompt !== null;
  }

  isStandalone(): boolean {
    return this.installed;
  }

  async promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
    if (!this.deferredPrompt) return 'unavailable';
    const promptEvent = this.deferredPrompt;
    this.deferredPrompt = null;
    this.listeners.onInstallAvailabilityChange?.(false);
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    return outcome;
  }

  /**
   * Queries the active Service Worker (and Cache Storage) to confirm the exact
   * precached SW hash currently stored on the device.
   */
  async getSwCacheInfo(
    cacheStorage: Pick<CacheStorage, 'keys'> | undefined = typeof caches !== 'undefined'
      ? caches
      : undefined,
  ): Promise<SwCacheInfo> {
    const buildVersion = getBuildVersion();
    const buildCacheHash = getBuildCacheHash();
    let activeSwHash: string | null = null;

    // 1. Ask the controlling Service Worker directly if present
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
      activeSwHash = await new Promise<string | null>((resolve) => {
        const timer = setTimeout(() => resolve(null), 600);
        try {
          const channel = new MessageChannel();
          channel.port1.onmessage = (ev) => {
            clearTimeout(timer);
            const hash = ev.data && typeof ev.data.hash === 'string' ? ev.data.hash : null;
            resolve(hash);
          };
          navigator.serviceWorker.controller?.postMessage({ type: 'GET_SW_INFO' }, [channel.port2]);
        } catch {
          clearTimeout(timer);
          resolve(null);
        }
      });
    }

    // 2. Also inspect Cache Storage keys directly (works even right after install before reload)
    let cacheKeys: string[] = [];
    if (cacheStorage && typeof cacheStorage.keys === 'function') {
      try {
        cacheKeys = await cacheStorage.keys();
      } catch {
        cacheKeys = [];
      }
    }

    const appCaches = cacheKeys.filter((k) => k.startsWith(CACHE_PREFIX));
    if (!activeSwHash && appCaches.length > 0) {
      const latestKey = appCaches[appCaches.length - 1];
      activeSwHash = latestKey.slice(CACHE_PREFIX.length);
    }

    const expectedKey = `${CACHE_PREFIX}${buildCacheHash}`;
    const cacheVerified =
      buildCacheHash !== 'dev' &&
      (appCaches.includes(expectedKey) || activeSwHash === buildCacheHash);

    return {
      buildVersion,
      buildCacheHash,
      activeSwHash,
      cacheVerified,
    };
  }

  /**
   * Requests persistent browser storage on first launch so Android Chrome / WebView
   * does not evict localStorage save progress or precached PWA assets under storage pressure.
   */
  async requestPersistentStorage(
    storageManager: Pick<StorageManager, 'persist' | 'persisted'> | undefined = typeof navigator !==
    'undefined'
      ? navigator.storage
      : undefined,
  ): Promise<boolean> {
    if (!storageManager || typeof storageManager.persist !== 'function') {
      return false;
    }
    try {
      if (typeof storageManager.persisted === 'function') {
        const already = await storageManager.persisted();
        if (already) {
          this.listeners.onPersistentStorageResult?.(true);
          return true;
        }
      }
      const granted = await storageManager.persist();
      this.listeners.onPersistentStorageResult?.(granted);
      return granted;
    } catch {
      return false;
    }
  }

  registerServiceWorker(): void {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    if (!import.meta.env.PROD) return;

    const register = () => {
      const hadController = Boolean(navigator.serviceWorker.controller);
      navigator.serviceWorker
        .register('./sw.js', { scope: './' })
        .then((reg) => {
          reg.addEventListener('updatefound', () => {
            const next = reg.installing;
            if (!next) return;
            next.addEventListener('statechange', () => {
              if (next.state === 'installed') {
                if (hadController) {
                  this.listeners.onUpdateReady?.();
                } else {
                  this.listeners.onOfflineReady?.();
                }
              }
            });
          });
        })
        .catch(() => {
          // Service worker registration unavailable (e.g. non-HTTPS context)
        });
    };

    if (document.readyState === 'complete') {
      register();
    } else {
      window.addEventListener('load', register, { once: true });
    }
  }
}
