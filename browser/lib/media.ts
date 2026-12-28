import { useSyncExternalStore } from "react";

// Whether the window fits a media query now.
export function useMedia(query: string) {
  const list = matchMedia(query);
  return useSyncExternalStore(
    (changed) => {
      list.addEventListener("change", changed);
      return () => list.removeEventListener("change", changed);
    },
    () => list.matches,
  );
}
