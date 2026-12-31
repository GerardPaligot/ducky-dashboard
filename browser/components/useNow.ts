import { useSyncExternalStore } from "react";

// One clock for the page, however many places show a time. It is read again each time,
// because a sum of the ticks would be wrong after a sleep.
let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  if (!listeners.size) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      for (const heard of listeners) heard();
    }, 5000);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) clearInterval(timer);
  };
}

export const useNow = () => useSyncExternalStore(subscribe, () => now);
