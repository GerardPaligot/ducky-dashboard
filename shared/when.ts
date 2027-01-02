// A moment in the time zone of the reader, such as "at 14:20" or "on Tue, Dec 29, 14:20".
export function whenText(date: string, now = new Date()) {
  const at = new Date(date);
  const time = { hour: "numeric", minute: "2-digit" } as const;
  return at.toDateString() === now.toDateString()
    ? "at " + at.toLocaleTimeString([], time)
    : "on " +
        at.toLocaleString([], {
          ...{ weekday: "short", month: "short", day: "numeric" },
          ...time,
        });
}
