import './styles/swiss.css';
import { NoctaveWebApp } from './ui/app';

const mount = document.getElementById('app');
if (mount) {
  new NoctaveWebApp(mount);
}

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
