/// <reference types="vite/client" />

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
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
