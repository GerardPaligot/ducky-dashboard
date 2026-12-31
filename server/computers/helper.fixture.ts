import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { type TestContext } from "node:test";
import { folder } from "../../testing/folder.ts";
import { createLink } from "./link.ts";
import { python } from "./ssh.ts";
import { bySsh, type Way } from "./way.ts";

// The real helper with the Python of this computer, in place of SSH to another one.

export const computer = "computer-1a2b3c4d";

export const startHere = (home: string) =>
  spawn(python[0], python.slice(1), {
    env: { ...process.env, HOME: home, SHELL: "/bin/sh" },
    stdio: "pipe",
  });

export const until = async (is: () => unknown, what: string) => {
  const end = Date.now() + 8_000;
  while (!is()) {
    if (Date.now() > end) throw Error("Never: " + what);
    await new Promise((r) => setTimeout(r, 10));
  }
};

export async function linked(
  t: TestContext,
  events = {},
  wayTo: (home: string) => Way | Promise<Way> = (home) =>
    bySsh("linux", () => startHere(home)),
) {
  const home = realpathSync(folder("home"));
  const link = createLink(computer, await wayTo(home), {
    ...{ changed() {}, connected() {} },
    ...events,
  });
  t.after(() => link.close());
  await until(() => link.state().kind === "ready", "ready");
  return { home, link };
}
