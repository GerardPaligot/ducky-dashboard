import { useEffect, useState } from "react";
import { demoMode } from "./connection.ts";

// A short text over the page.
export function useNotice() {
  const [{ text, failed, isSaid }, setNotice] = useState<{
    text: string;
    failed: boolean;
    // Another part of the page says it to a screen reader.
    isSaid?: boolean;
  }>({ text: "", failed: false });
  useEffect(() => {
    // A longer notice needs more time to read.
    const timeout = setTimeout(
      // Another notice can arrive just before this ends, and must stay.
      () =>
        setNotice((now) =>
          now.text === text ? { text: "", failed: false } : now,
        ),
      Math.max(3200, text.length * 80),
    );
    return () => clearTimeout(timeout);
  }, [text]);
  const notify = (text: string, failed = false) => setNotice({ text, failed });
  const named = (text: string) => (demoMode ? "Demo · " : "") + text;
  return {
    ...{ text, failed, isSaid },
    notify,
    report: (text: string) => notify(named(text)),
    // The end of a click.
    tell: (text: string) =>
      setNotice({ text: named(text), failed: false, isSaid: true }),
  };
}
