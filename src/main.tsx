import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { registerAutoUpdatingSW } from './lib/swUpdate';

// Register DayGrid's auto-updating PWA Service Worker (updateViaCache: 'none')
registerAutoUpdatingSW();

createRoot(document.getElementById('root')!).render(<App />);
