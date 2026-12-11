import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Register the DaySheet offline PWA Service Worker
if ('serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      // Register Periodic Background Sync fallback where supported by installed PWAs
      const regWithSync = registration as ServiceWorkerRegistration & {
        periodicSync?: {
          register: (tag: string, options: { minInterval: number }) => Promise<void>;
        };
      };
      if (regWithSync.periodicSync) {
        void regWithSync.periodicSync
          .register('daysheet-alarm-check', { minInterval: 15 * 60 * 1000 })
          .catch(() => {
            // Permission not granted or unsupported in browser tab mode
          });
      }
    },
  });
}

createRoot(document.getElementById('root')!).render(<App />);
