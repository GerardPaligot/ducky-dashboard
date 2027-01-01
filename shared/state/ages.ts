// How long ago something was, in one short word.
export function age(date?: string) {
  if (!date || !Number.isFinite(Date.parse(date))) return "—";
  const m = Math.max(0, Math.floor((Date.now() - Date.parse(date)) / 60000));
  return m < 1
    ? "now"
    : m < 60
      ? m + "m"
      : m < 1440
        ? Math.floor(m / 60) + "h"
        : Math.floor(m / 1440) + "d";
}

// The same in a sentence, such as "2h ago".
export const ago = (date?: string) => age(date).replace(/\d+.$/, "$& ago");

// The same after a verb, such as "read just now".
export const since = (date?: string) => ago(date).replace("now", "just now");
