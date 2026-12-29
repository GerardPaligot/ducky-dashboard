import { type Code } from "../services/index.ts";

// How a reviewer finds where a change starts, and where it writes what it found. Without a
// code service, Ducky says the first and gets the second.

export const readBase = ({ command, none }: Code) =>
  none
    ? "Ducky says where the change starts, as described below."
    : `Read its base branch with ${command} and fetch it.`;

export const postedAt = ({ name, none }: Code) =>
  none ? "in Ducky" : "on " + name;
