// Moves the tunnel of the paired devices after an update by an older script, which does not know
// their socket. With a tunnel that is right, it only reads a file.
import { homedir } from "node:os";
import { join } from "node:path";
import { followTunnel } from "../deploy/tunnel.mjs";
import { afterUpdate } from "./after-update.ts";
import { linked, readProgress, writeProgress } from "./storage/release.ts";

export function openTunnel({
  env = process.env,
  every = 1000,
  folder = join(homedir(), ".ducky"),
  follow = followTunnel,
  isInstalled,
  note,
}: {
  env?: NodeJS.ProcessEnv;
  every?: number;
  folder?: string;
  follow?: typeof followTunnel;
  // The service is the live version, and not one of a workspace.
  isInstalled: boolean;
  note(line: string): void;
}) {
  if (!isInstalled) return { close() {} };

  async function work() {
    const commit = linked(folder, "current")!;
    const before = linked(folder, "previous");
    const at = (name: string) => join(folder, "releases", name);
    const sentence = await follow({
      ...{ version: at(commit), before: before && at(before), env },
    });
    if (!sentence) return;
    note(sentence);
    const { message } = readProgress(folder)!;
    if (message?.includes(sentence)) return;
    writeProgress(folder, commit, "done", {
      message: [message, sentence].filter(Boolean).join(" "),
    });
  }

  return afterUpdate({ every, folder, work });
}
