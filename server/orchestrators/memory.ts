import { type Worktrees } from "../git.ts";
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
  // The Git folder of the followed checkout. Its path never changes, so Ducky reads it
  // until Git answers once. Only this one also serves an action, which compares it with
  // the folder that Git gives now for each project.
  followed: undefined as string | undefined,
});

export type Memory = ReturnType<typeof createMemory>;

// Rejects when the read does. Then the last answer is still in `known`.
export async function remember<K, T>(
  known: Known<K, T>,
  key: K,
  read: () => Promise<T>,
) {
  const value = await read();
  known.set(key, { value, at: Date.now() });
  return value;
}
