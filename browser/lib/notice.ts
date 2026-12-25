import { useEffect, useState } from "react";
import { demoMode } from "./connection.ts";

// A short text over the page.
export function useNotice() {
  const [{ text, failed }, setNotice] = useState({ text: "", failed: false });
  useEffect(() => {
    // A longer notice needs more time to read.
    const timeout = setTimeout(
      () => setNotice({ text: "", failed: false }),
      Math.max(3200, text.length * 80),
    );
    return () => clearTimeout(timeout);
  }, [text]);
  const notify = (text: string, failed = false) => setNotice({ text, failed });
  return {
    text,
    failed,
    notify,
    report: (text: string) => notify((demoMode ? "Demo · " : "") + text),
  };
}
