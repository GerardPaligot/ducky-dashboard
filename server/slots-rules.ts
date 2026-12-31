import { isSuspended } from "../shared/waiting.ts";

// Until when an account that was almost used, a missing tool or a silent computer held it
// back.
export const heldUntil = (
  {
    heldUntil,
    state,
  }: { heldUntil?: string; state: Parameters<typeof isSuspended>[0] },
  now: number,
) => (isSuspended(state) ? now : Date.parse(heldUntil ?? "") || 0);
