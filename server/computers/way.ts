import { reasonIn, startSsh, type Child, type Reason } from "./ssh.ts";

// How Ducky reaches another computer. What goes through the connection is the same for each way.
export type Way = {
  // Starts one connection. It has the shape of a process, as `startSsh` gives it.
  open(): Child;
  // Why it ended, from its exit code and its last words.
  reason(code: number | null, said: string): Reason;
  // Tells when another try is worth it, such as when the computer called. Gives what stops it.
  listen?(worthIt: () => void): () => void;
};

export const bySsh = (ssh: string, start = startSsh): Way => ({
  open: () => start(ssh),
  reason: reasonIn,
});

// What the service on a joined computer speaks, and the oldest one that Ducky accepts.
export const joinedNow = 1;
export const joinedLeast = 1;
