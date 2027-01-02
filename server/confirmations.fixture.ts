import { stable } from "../shared/team.ts";
import { codeTime, type Confirmation } from "./storage/confirmations.ts";
import { type Stores } from "./storage/index.ts";

// The store without its database.
export function memory(): Stores["confirmations"] {
  const all = new Map<string, Confirmation>();
  const at = (now: number) => new Date(now).toISOString();
  const change = (code: string, more: Partial<Confirmation>) =>
    all.set(code, { ...all.get(code)!, ...more });
  return {
    add: (one) => void all.set(one.code, one),
    get: (code) => all.get(code),
    take(code, now = 0) {
      if (all.get(code)?.state !== "shown") return false;
      change(code, { state: "taken", takenAt: at(now) });
      return true;
    },
    end(code, end, now = 0) {
      const { prompts: _, ...shown } = all.get(code)!.shown;
      change(code, { ...end, shown, request: undefined, endedAt: at(now) });
    },
    recent: ({ action, input, projectId }, now = 0) =>
      [...all.values()].findLast(
        (c) =>
          c.action === action &&
          c.projectId === projectId &&
          stable(c.input) === stable(input) &&
          !!c.takenAt &&
          now - Date.parse(c.takenAt) < codeTime,
      ),
    takenSince: (target, since) =>
      [...all.values()].some(
        (c) => c.target === target && !!c.takenAt && c.takenAt > since,
      ),
    clean() {},
    close() {},
  };
}
