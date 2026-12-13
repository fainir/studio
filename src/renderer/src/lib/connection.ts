import { useSyncExternalStore } from 'react';

function subscribe(change: () => void) {
  window.addEventListener('online', change);
  window.addEventListener('offline', change);
  return () => {
    window.removeEventListener('online', change);
    window.removeEventListener('offline', change);
  };
}

// A hint for choosing what to show first. A network connection doesn't prove a service is reachable.
export function useOffline() {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine === false,
    () => false
  );
}
