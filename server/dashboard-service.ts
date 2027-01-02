// Runs the dashboard for a service that has none installed beside it: in a workspace for as
// long as the service runs, and after an update from a version without one until it has its own
// service.
import { fork } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { manager } from "../deploy/service.mjs";
import { labels, writeDashboard } from "../deploy/services.mjs";
import { linked, lockReleases, readProgress } from "./storage/release.ts";

const between = 5000;

// A child that ends with this process. One that stops starts again.
export function runDashboard({
  entry = fileURLToPath(
    new URL("../command/dashboard/index.ts", import.meta.url),
  ),
  note,
  socket,
}: {
  entry?: string;
  note: (line: string) => void;
  socket: string;
}) {
  let over = false;
  let timer: NodeJS.Timeout | undefined;
  let child = start();

  function start() {
    const started = fork(entry, {
      env: { ...process.env, DUCKY_DASHBOARD_SOCKET: socket },
    });
    let ended = false;
    const end = () => {
      if (ended || over) return;
      ended = true;
      note("The dashboard stopped, and starts again.");
      timer = setTimeout(() => (child = start()), between);
    };
    started.on("error", end);
    started.on("exit", end);
    return started;
  }

  return {
    // Once it gave its ports back.
    async stop() {
      over = true;
      clearTimeout(timer);
      if (child.exitCode !== null || child.signalCode !== null) return;
      const ended = new Promise((resolve) => child.once("exit", resolve));
      if (child.connected) child.disconnect();
      else child.kill();
      await ended;
    },
  };
}

type Run = () => { stop(): Promise<void> };

const ofSystem = {
  // Only the file counts: the script of an update writes it before it starts the service.
  isThere: () => !!manager && existsSync(manager.fileOf(labels.dashboard)),
  async install() {
    await writeDashboard(process.env);
    await manager!.start(labels.dashboard);
  },
  remove: async () => {
    await manager!.stop(labels.dashboard, { atMost: between });
    await manager!.forget(labels.dashboard);
  },
};

// The script of an older version updates to this one, and knows only one service. It can still
// go back, and then needs the ports. So the dashboard is a child until this script is done.
export function openDashboard({
  every = 1000,
  folder = join(homedir(), ".ducky"),
  isInstalled,
  note,
  run,
  system = ofSystem,
}: {
  every?: number;
  folder?: string;
  // The service is the live version, and not one of a workspace.
  isInstalled: boolean;
  note: (line: string) => void;
  run: Run;
  system?: typeof ofSystem;
}) {
  if (isInstalled && system.isThere()) return { close() {} };
  let child = run();
  let timer: NodeJS.Timeout | undefined;

  async function install() {
    // The next release waits, and a script that runs has it until its end.
    const lock = lockReleases(folder);
    if (!lock) return false;
    try {
      // Another version can have begun meanwhile.
      if (!isDone()) return false;
      await child.stop();
      try {
        await system.install();
      } catch {
        note(
          "The service of the dashboard could not be installed, so Ducky runs it itself until its next start.",
        );
        await system.remove().catch(() => {});
        child = run();
      }
      return true;
    } finally {
      lock.close();
    }
  }

  function isDone() {
    const last = readProgress(folder);
    return last?.step === "done" && last.commit === linked(folder, "current");
  }

  const look = () =>
    (timer = setTimeout(async () => {
      const over = isDone() && (await install().catch(() => false));
      if (!over) look();
    }, every).unref());
  if (isInstalled) look();
  return {
    close() {
      clearTimeout(timer);
      void child.stop();
    },
  };
}
