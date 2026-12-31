import { counted } from "./stage-line.ts";

const minute = 60_000;

// A length of time in its two largest units, such as "3 h 20 min".
export function timeText(ms?: number) {
  if (ms === undefined) return "Unknown";
  if (ms > 0 && ms < minute) return "Under 1 min";
  const minutes = Math.round(ms / minute);
  const [days, hours, rest] = [
    Math.floor(minutes / 1440),
    Math.floor((minutes % 1440) / 60),
    minutes % 60,
  ];
  const parts = days
    ? [counted(days, "day"), hours && hours + " h"]
    : [hours && hours + " h", (rest || !hours) && rest + " min"];
  return parts.filter(Boolean).join(" ");
}
