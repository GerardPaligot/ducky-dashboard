import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { type Inventory, type Origin, type Worktrees } from "./index.ts";

interface Kept<T> {
  value: T;
  at: number;
}

type Known<K, T> = Map<K, Kept<T>>;

// What each tool and Git answered last, until Ducky stops. The page shows it while
// they do not answer. An action never uses it.
export const createMemory = () => ({
  tools: new Map() as Known<OrchestratorId, Inventory>,
  // By project.
  origins: new Map() as Known<string, Origin>,
  worktrees: new Map() as Known<string, Worktrees>,
  branches: new Map() as Known<string, string | null>,
  // The Git folder of the followed checkout.
  followed: new Map() as Known<"", string>,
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
