import { isSlow } from "./away.ts";
import { type Reason } from "./ssh.ts";

// What the owner can do about a computer that Ducky cannot use now.
export const reasonText = (name: string, reason: Reason | undefined) =>
  ({
    "host-key": `SSH does not know the key of ${name} yet, or it is another one now. Connect to it once in Terminal, and accept its key if it is the right computer.`,
    "sign-in": `SSH could not sign in to ${name}. Make it work there without a password, then check again.`,
    python: `${name} has no Python 3. Install it there, then check again.`,
    ssh: "The ssh command is missing on this Mac.",
    unreachable: `${name} cannot be reached. It is off, or not on the network.`,
    silent: `${name} does not answer.`,
  })[reason ?? "silent"];

// Why a question got no answer. A late one is not a computer that is away.
export const noAnswer = (name: string, error?: unknown) =>
  isSlow(error) ? `${name} was too slow.` : `${name} does not answer.`;
