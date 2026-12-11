/**
 * Automatic Service Worker registration & seamless update detection for DayGrid.
 * Guarantees installed PWAs pick up new deployments automatically without ever
 * clearing localStorage or IndexedDB user data.
 */

const UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes
const RELOAD_GUARD_KEY = 'daygrid:sw_last_reload_at';
const RELOAD_COOLDOWN_MS = 15_000;
const SW_UPDATED_EVENT = 'daygrid:sw-updated';

let initialized = false;

function canSafelyReload(): boolean {
  try {
    const raw = sessionStorage.getItem(RELOAD_GUARD_KEY);
    if (raw) {
      const elapsed = Date.now() - Number(raw);
      if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed < RELOAD_COOLDOWN_MS) {
        return false;
      }
    }
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
    return true;
  } catch {
    return true;
  }
}

/**
 * Subscribe to the "DayGrid updated with new features!" notification event
 * emitted right before the seamless one-time reload.
 */
export function onServiceWorkerUpdated(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = () => listener();
  window.addEventListener(SW_UPDATED_EVENT, handler);
  return () => window.removeEventListener(SW_UPDATED_EVENT, handler);
}

/**
 * Registers `/sw.js` with `{ updateViaCache: 'none' }`, runs periodic & focus/online
 * update checks, and triggers a loop-safe reload when a newer Service Worker takes control.
 */
export function registerAutoUpdatingSW(): void {
  if (initialized) return;
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  initialized = true;

  // Track whether a controller was already active before this registration.
  // First-time installs should not force a page reload; only true updates should.
  let hadController = Boolean(navigator.serviceWorker.controller);
  let reloadScheduled = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) {
      hadController = true;
      return;
    }
    if (reloadScheduled) return;
    if (!canSafelyReload()) return;

    reloadScheduled = true;
    window.dispatchEvent(new Event(SW_UPDATED_EVENT));

    window.setTimeout(() => {
      window.location.reload();
    }, 900);
  });

  const attachUpdateChecks = (registration: ServiceWorkerRegistration) => {
    const checkForUpdate = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      void registration.update().catch(() => {
        // Ignore transient offline or network errors during background update checks
      });
    };

    // 1. Check immediately on launch
    checkForUpdate();

    // 2. Check whenever user switches back to the installed app / tab
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        checkForUpdate();
      }
    });

    // 3. Check immediately when the device reconnects to the internet
    window.addEventListener('online', () => {
      checkForUpdate();
    });

    // 4. Periodic 15-minute update check while the app remains open
    window.setInterval(checkForUpdate, UPDATE_CHECK_INTERVAL_MS);

    // Preserve Periodic Background Sync fallback where supported by installed PWAs
    const regWithSync = registration as ServiceWorkerRegistration & {
      periodicSync?: {
        register: (tag: string, options: { minInterval: number }) => Promise<void>;
      };
    };
    if (regWithSync.periodicSync) {
      void regWithSync.periodicSync
        .register('daysheet-alarm-check', { minInterval: UPDATE_CHECK_INTERVAL_MS })
        .catch(() => {
          // Permission not granted or unsupported in browser tab mode
        });
    }
  };

  void navigator.serviceWorker
    .register('/sw.js', {
      scope: '/',
      updateViaCache: 'none',
    })
    .then((registration) => {
      attachUpdateChecks(registration);
    })
    .catch(() => {
      // Service Worker registration unavailable in restricted context
    });
}
