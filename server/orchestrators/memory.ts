import { type Worktrees } from "../git.ts";
import { inTime } from "../sources/cache.ts";
import { type Origin } from "./index.ts";

interface Kept<T> {
  value: T;
  at: number;
}

type Known<K, T> = Map<K, Kept<T>>;

// What Git answered last, until Ducky stops. The page shows it while
// it does not answer. An action never uses it.
export const createMemory = () => ({
  // By project.
  origins: new Map() as Known<string, Origin>,
  worktrees: new Map() as Known<string, Worktrees>,
  branches: new Map() as Known<string, string | null>,
  // The state of the branches of origin, by project.
  states: new Map() as Known<string, string>,
});

export type Memory = ReturnType<typeof createMemory>;

// Rejects when the read does. Then the last answer is still in `known`.
export async function remember<K, T>(
  known: Known<K, T>,
  key: K,
  read: () => Promise<T>,
) {
  const at = Date.now();
  const value = await read();
  // A read that started later can end first.
  if (at >= (known.get(key)?.at ?? 0)) known.set(key, { value, at });
  return value;
}

// An answer of Git that is this young still counts.
const recent = 60_000;

// With `saved`, the last answer when `read` fails. A page also takes it when Git is slow,
// and with `kept`, without asking.
export async function recallIn<K, T>(
  { saved, kept }: { saved: boolean; kept: boolean },
  known: Known<K, T>,
  key: K,
  read: () => Promise<T>,
): Promise<{ value: T | undefined; failed: boolean }> {
  const last = saved ? known.get(key) : undefined;
  if (last && kept) return { value: last.value, failed: false };
  const asked = remember(known, key, read).then(
    (value) => ({ value, failed: false }),
    () => ({ value: saved ? known.get(key)?.value : undefined, failed: true }),
  );
  if (!last) return asked;
  return inTime(asked, () => ({
    value: last.value,
    failed: Date.now() - last.at >= recent,
  }));
}
