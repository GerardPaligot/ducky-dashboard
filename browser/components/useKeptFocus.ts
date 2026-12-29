import { useLayoutEffect, useRef, type FocusEvent } from "react";

// Keeps the focus in a part of the page when an answer removes or disables the button that had it.
export function useKeptFocus<T extends HTMLElement>(target: string) {
  const ref = useRef<T>(null);
  const focused = useRef(false);
  // Before a dialog sees that the focus is lost, because it would take it.
  useLayoutEffect(() => {
    // The dialog over it has the focus.
    if (ref.current?.closest("[aria-hidden=true]")) return;
    const now = document.activeElement;
    // A button that was just disabled has the focus for one more moment.
    if (focused.current && (now === document.body || now?.matches(":disabled")))
      // An answer does not move the page that the owner reads.
      ref.current
        ?.querySelector<HTMLElement>(target)
        ?.focus({ preventScroll: true });
  });
  return {
    ref,
    onFocus() {
      focused.current = true;
    },
    onBlur({ relatedTarget }: FocusEvent) {
      // A dialog that opens over it gives the focus back, but what had it can be gone.
      const dialog = relatedTarget?.closest("[role=dialog]");
      focused.current = !!dialog && !dialog.contains(ref.current);
    },
  };
}
