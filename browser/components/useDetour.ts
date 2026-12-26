import { useLayoutEffect, useRef, useState } from "react";

// Shows something else in the place of a form that stays on the page. When it is over,
// the focus returns to where it was, or goes to what the form names.
export function useDetour<Name extends string>() {
  const [away, setAway] = useState<Name>();
  const form = useRef<HTMLDivElement>(null);
  const origin = useRef<HTMLElement>(null);
  const wanted = useRef<string>(undefined);
  // After each render, because what the form names can appear a little later.
  useLayoutEffect(() => {
    if (away || !origin.current) return;
    const at = document.activeElement;
    // The owner went on meanwhile.
    if (at !== form.current && form.current?.contains(at)) {
      origin.current = null;
      return;
    }
    const to = wanted.current
      ? form.current?.querySelector<HTMLElement>(wanted.current)
      : origin.current;
    // Without a focus in it, the dialog would take it in the next frame.
    (to ?? form.current)?.focus();
    if (to) origin.current = null;
  });
  return {
    away,
    form,
    leaveTo(name: Name) {
      origin.current = document.activeElement as HTMLElement;
      setAway(name);
    },
    back(selector?: string) {
      wanted.current = selector;
      setAway(undefined);
    },
  };
}
