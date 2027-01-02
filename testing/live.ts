// Keeps the tests away from the Ducky that runs on this Mac. macOS itself refuses, for a
// process and all that it starts, also when a false launchctl is gone from the PATH.
import { statSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";

const launchctl = "/bin/launchctl";
const isMac = process.platform === "darwin";

// Asks macOS, because a variable could say it without being true.
export function apart() {
  if (!isMac) return true;
  try {
    statSync(launchctl);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function rules() {
  // A test can change HOME.
  const { homedir } = userInfo();
  const folders = [".ducky", "Library/LaunchAgents"].map(
    (name) => `(subpath ${JSON.stringify(join(homedir, name))})`,
  );
  return `(version 1)
(allow default)
(deny process-exec* file-read* (literal "${launchctl}"))
(deny file-write* ${folders.join(" ")})
(deny network-outbound (remote ip "*:4179") (remote ip "*:4180"))
(deny network-outbound (subpath ${JSON.stringify(join(homedir, ".ducky"))}))
(deny signal)
(allow signal (target same-sandbox))
; It belongs to root, and macOS does not start such a program in a sandbox.
(allow process-exec* (literal "/bin/ps") (with no-sandbox))`;
}

// The command that starts this one apart. What is apart already cannot do it again.
export const startApart = (
  command: string,
  args: string[],
): [string, string[]] =>
  apart()
    ? [command, args]
    : ["/usr/bin/sandbox-exec", ["-p", rules(), command, ...args]];
