import { useCallback, useEffect, useState } from 'react';
import { isNativeCapacitorApp } from '../utils/capacitorNativeAlarm';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __deferredInstallPrompt?: BeforeInstallPromptEvent | null;
    __pwaInstalled?: boolean;
    __daygridInstallListenersAttached?: boolean;
  }
}

const PROMPT_EVENT = 'pwa-install-ready';
const INSTALLED_EVENT = 'pwa-installed';

// Capture beforeinstallprompt immediately on script load (even before React mounts)
if (typeof window !== 'undefined' && !window.__daygridInstallListenersAttached) {
  window.__daygridInstallListenersAttached = true;

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    window.__deferredInstallPrompt = e as BeforeInstallPromptEvent;
    window.dispatchEvent(new Event(PROMPT_EVENT));
  });

  window.addEventListener('appinstalled', () => {
    window.__deferredInstallPrompt = null;
    window.__pwaInstalled = true;
    window.dispatchEvent(new Event(INSTALLED_EVENT));
  });
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  if (isNativeCapacitorApp()) return true;
  if (window.__pwaInstalled) return true;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    nav.standalone === true
  );
}

interface BrowserEnvironment {
  isIOS: boolean;
  isAndroid: boolean;
  isMobile: boolean;
  isDesktop: boolean;
  isMacSafari: boolean;
  isFirefox: boolean;
  isInAppBrowser: boolean;
  inAppBrowserName: string | null;
}

function detectBrowserEnvironment(): BrowserEnvironment {
  if (typeof window === 'undefined') {
    return {
      isIOS: false,
      isAndroid: false,
      isMobile: false,
      isDesktop: true,
      isMacSafari: false,
      isFirefox: false,
      isInAppBrowser: false,
      inAppBrowserName: null,
    };
  }

  const ua = window.navigator.userAgent || '';
  const uaLower = ua.toLowerCase();

  const isIOS =
    /iphone|ipad|ipod/.test(uaLower) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
  const isAndroid = /android/.test(uaLower);
  const isMobile = isIOS || isAndroid || /mobile|tablet/.test(uaLower);
  const isDesktop = !isMobile;

  const isFirefox = /firefox|fxios/.test(uaLower);
  const isMacSafari =
    isDesktop &&
    /macintosh/.test(uaLower) &&
    /safari/.test(uaLower) &&
    !/chrome|chromium|edg|opr|brave|crios|fxios/.test(uaLower);

  let inAppBrowserName: string | null = null;
  if (/whatsapp/i.test(ua)) {
    inAppBrowserName = 'WhatsApp';
  } else if (/instagram/i.test(ua)) {
    inAppBrowserName = 'Instagram';
  } else if (/fban|fbav|fb_iab|messenger/i.test(ua)) {
    inAppBrowserName = 'Facebook';
  } else if (/\bgsa\/|googleapp/i.test(ua)) {
    inAppBrowserName = 'Google App';
  } else if (/line\//i.test(ua)) {
    inAppBrowserName = 'LINE';
  } else if (/snapchat/i.test(ua)) {
    inAppBrowserName = 'Snapchat';
  } else if (/bytedancewebview|musical_ly|tiktok/i.test(ua)) {
    inAppBrowserName = 'TikTok';
  } else if (/linkedinapp/i.test(ua)) {
    inAppBrowserName = 'LinkedIn';
  } else if (/twitter|x-client/i.test(ua)) {
    inAppBrowserName = 'X';
  } else if (/telegram/i.test(ua)) {
    inAppBrowserName = 'Telegram';
  } else if (isAndroid && /;\s*wv\)/i.test(ua) && !isNativeCapacitorApp()) {
    inAppBrowserName = 'In-App Browser';
  }

  return {
    isIOS,
    isAndroid,
    isMobile,
    isDesktop,
    isMacSafari,
    isFirefox,
    isInAppBrowser: inAppBrowserName !== null,
    inAppBrowserName,
  };
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    typeof window !== 'undefined' ? window.__deferredInstallPrompt ?? null : null
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectStandalone());
  const [justInstalled, setJustInstalled] = useState(false);
  const [env] = useState<BrowserEnvironment>(() => detectBrowserEnvironment());

  useEffect(() => {
    const syncPrompt = () => {
      setDeferredPrompt(window.__deferredInstallPrompt ?? null);
    };

    const handleInstalled = () => {
      window.__deferredInstallPrompt = null;
      window.__pwaInstalled = true;
      setDeferredPrompt(null);
      setIsInstalled(true);
      setJustInstalled(true);
    };

    const handleRawBeforeInstall = (e: Event) => {
      e.preventDefault();
      window.__deferredInstallPrompt = e as BeforeInstallPromptEvent;
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    syncPrompt();
    setIsInstalled(detectStandalone());

    const standaloneQuery = window.matchMedia('(display-mode: standalone)');
    const wcoQuery = window.matchMedia('(display-mode: window-controls-overlay)');
    const handleDisplayModeChange = () => {
      setIsInstalled(detectStandalone());
    };

    window.addEventListener(PROMPT_EVENT, syncPrompt);
    window.addEventListener(INSTALLED_EVENT, handleInstalled);
    window.addEventListener('beforeinstallprompt', handleRawBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    standaloneQuery.addEventListener('change', handleDisplayModeChange);
    wcoQuery.addEventListener('change', handleDisplayModeChange);

    return () => {
      window.removeEventListener(PROMPT_EVENT, syncPrompt);
      window.removeEventListener(INSTALLED_EVENT, handleInstalled);
      window.removeEventListener('beforeinstallprompt', handleRawBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
      standaloneQuery.removeEventListener('change', handleDisplayModeChange);
      wcoQuery.removeEventListener('change', handleDisplayModeChange);
    };
  }, []);

  useEffect(() => {
    if (!justInstalled) return;
    const timer = window.setTimeout(() => setJustInstalled(false), 6000);
    return () => window.clearTimeout(timer);
  }, [justInstalled]);

  const dismissInstalledToast = useCallback(() => {
    setJustInstalled(false);
  }, []);

  const install = useCallback(async (): Promise<boolean> => {
    const promptEvent = window.__deferredInstallPrompt ?? deferredPrompt;
    if (!promptEvent) return false;
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      window.__deferredInstallPrompt = null;
      setDeferredPrompt(null);
      if (outcome === 'accepted') {
        window.__pwaInstalled = true;
        setIsInstalled(true);
        setJustInstalled(true);
        return true;
      }
      return false;
    } catch {
      window.__deferredInstallPrompt = null;
      setDeferredPrompt(null);
      return false;
    }
  }, [deferredPrompt]);

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    justInstalled,
    dismissInstalledToast,
    isIOS: env.isIOS,
    isAndroid: env.isAndroid,
    isMobile: env.isMobile,
    isDesktop: env.isDesktop,
    isMacSafari: env.isMacSafari,
    isFirefox: env.isFirefox,
    isInAppBrowser: env.isInAppBrowser,
    inAppBrowserName: env.inAppBrowserName,
    install,
  };
}
