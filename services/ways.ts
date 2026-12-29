// How Ducky runs the command of each service, by its folder. The server fills it from the
// settings of the owner, and the page from the snapshot, so each side has its own copy.
export type Way =
  | { kind: "public" }
  | { kind: "launcher"; skill: string; command?: string }
  // Ducky cannot read its settings.
  | { kind: "unknown" };

let ways: Record<string, Way> = {};

// Replaces all of them.
export const setWays = (all: Record<string, Way>) => {
  ways = all;
};

export const wayOf = (folder: string): Way =>
  ways[folder] ?? { kind: "public" };
