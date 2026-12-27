import { useEffect, useRef } from "react";

// Keeps the focus in a part of the page when an answer removes the button that had it.
export function useKeptFocus<T extends HTMLElement>(target: string) {
  const ref = useRef<T>(null);
  const focused = useRef(false);
  useEffect(() => {
    if (focused.current && document.activeElement === document.body)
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
