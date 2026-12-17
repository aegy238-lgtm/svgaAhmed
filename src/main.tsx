import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './firebase';
import './index.css';

if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    if (
      reason instanceof TypeError &&
      (reason.message?.includes('Failed to fetch') || reason.message?.includes('NetworkError'))
    ) {
      event.preventDefault();
    }
  });
}

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  let swRegistration: ServiceWorkerRegistration | undefined;
  const hadController = Boolean(navigator.serviceWorker.controller);

  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      swRegistration = registration;
      void registration?.update().catch(() => {});
    },
  });

  if (hadController) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      try {
        if (sessionStorage.getItem('ahmed_sw_reloaded_v2')) return;
        sessionStorage.setItem('ahmed_sw_reloaded_v2', '1');
      } catch {
        // Ignore sessionStorage restrictions
      }
      window.location.reload();
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void swRegistration?.update().catch(() => {});
    }
  });
}

createRoot(document.getElementById('root')!).render(<App />);
