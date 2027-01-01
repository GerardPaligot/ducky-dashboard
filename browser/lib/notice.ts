import { useEffect, useState } from "react";
import { demoMode } from "./connection.ts";

// A short text over the page.
export function useNotice() {
  const [{ text, failed, isSaid, stays, said }, setNotice] = useState<{
    text: string;
    failed: boolean;
    // Another part of the page says it to a screen reader.
    isSaid?: boolean;
    // Until the owner closes it, or another notice takes its place.
    stays?: boolean;
    // Each notice has its own, also one with the words of the one before.
    said?: symbol;
  }>({ text: "", failed: false });
  useEffect(() => {
    if (stays) return;
    // A longer notice needs more time to read.
    const timeout = setTimeout(
      // Another notice can arrive just before this ends, and must stay.
      () =>
        setNotice((now) =>
          now.said === said ? { text: "", failed: false } : now,
        ),
      Math.max(3200, text.length * 80),
    );
    return () => clearTimeout(timeout);
  }, [said, text, stays]);
  const notify = (text: string, failed = false, stays = false) =>
    setNotice({ text, failed, stays, said: Symbol() });
  const named = (text: string) => (demoMode ? "Demo · " : "") + text;
  return {
    ...{ text, failed, isSaid, stays },
    close: () => setNotice({ text: "", failed: false }),
    notify,
    report: (text: string) => notify(named(text)),
    // The end of a click.
    tell: (text: string) =>
      setNotice({
        ...{ text: named(text), failed: false, isSaid: true },
        said: Symbol(),
      }),
  };
}
