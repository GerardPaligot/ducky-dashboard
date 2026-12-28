import { useLayoutEffect, useRef } from "react";

// Keeps the focus in a part of the page when an answer removes or disables the button that had it.
export function useKeptFocus<T extends HTMLElement>(target: string) {
  const ref = useRef<T>(null);
  const focused = useRef(false);
  // Before a dialog sees that the focus is lost, because it would take it.
  useLayoutEffect(() => {
    const now = document.activeElement;
    // A button that was just disabled has the focus for one more moment.
    if (focused.current && (now === document.body || now?.matches(":disabled")))
      ref.current?.querySelector<HTMLElement>(target)?.focus();
  });
  return {
    ref,
    onFocus() {
      focused.current = true;
    },
    onBlur() {
      focused.current = false;
    },
  };
}
