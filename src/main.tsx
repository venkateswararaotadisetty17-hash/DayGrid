import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { isNativeCapacitorApp } from './utils/capacitorNativeAlarm';

const isNativeApp = isNativeCapacitorApp();

if (isNativeApp) {
  document.documentElement.classList.add('capacitor-native');
} else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      void registration.update().catch(() => {});
    },
  });
}

createRoot(document.getElementById('root')!).render(<App />);
