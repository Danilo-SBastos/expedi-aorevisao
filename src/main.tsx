import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Ignora falhas de registro em contextos restritos sem SW
    });
  });
}

createRoot(document.getElementById('root')!).render(<App />);
