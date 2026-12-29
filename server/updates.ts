import { execFile, spawn } from "node:child_process";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  type Progress,
  type UpdateRequest,
  type UpdateStatus,
} from "../shared/schema/updates.ts";
import { cached } from "./sources/cache.ts";
import { type AllLimits } from "./sources/limits.ts";
import { copyNeeded } from "./storage/backups.ts";
import {
  gitId,
  installedServices,
  isReady,
  linked,
  lockReleases,
  otherServices,
  preparationFailed,
  readProgress,
  recordFailedPreparation,
  releaseDate,
  servicePlist,
  servicesCommands,
  updateLabel,
  writeProgress,
} from "./storage/release.ts";

// One commit of the main branch of Ducky itself, with the state of its checks.
export interface MainCommit {
  commit: string;
  date: string;
  title: string;
  url?: string;
  ci: "passed" | "failed" | "pending" | "none";
  services?: string;
  gateway?: string;
}

const short = (commit: string) => commit.slice(0, 7);
const finished = (step: Progress["step"]) =>
  step === "done" || step === "failed";

// The job runs outside the service of Ducky, which it stops. macOS starts it
// again after a restart, until the release script removes its file.
export async function startJob(folder: string, args: string[]) {
  const execute = promisify(execFile);
  const domain = "gui/" + process.getuid!();
  const target = `${domain}/${updateLabel}`;
  const plist = servicePlist(updateLabel);
  const output = join(folder, "update-output.log");
  const loaded = () =>
    execute("launchctl", ["print", target]).then(
      () => true,
      () => false,
    );
  if (await loaded()) {
    await execute("launchctl", ["bootout", target]).catch(() => {});
    for (let i = 0; i < 50 && (await loaded()); i++) await sleep(100);
  }
  await rm(output, { force: true });
  await mkdir(dirname(plist), { recursive: true });
  const draft = join(folder, "update.plist");
  await writeFile(
    draft,
    JSON.stringify({
      Label: updateLabel,
      ProgramArguments: [process.execPath, ...args],
      // The job must use the same ~/.ducky as this server.
      EnvironmentVariables: { PATH: process.env.PATH, HOME: homedir() },
      WorkingDirectory: folder,
      StandardOutPath: output,
      StandardErrorPath: output,
      RunAtLoad: true,
    }),
    { mode: 0o600 },
  );
  await execute("plutil", ["-convert", "xml1", draft]);
  await rename(draft, plist);
  try {
    await execute("launchctl", ["bootstrap", domain, plist]);
  } catch (error) {
    await rm(plist, { force: true });
    throw error;
  }
}

export type Preparation = {
  // True when it ended without an error, also when it had nothing to do.
  ended: Promise<boolean>;
  stop(): void;
};

export function startPreparation(folder: string, args: string[]): Preparation {
  const child = spawn(process.execPath, args, {
    cwd: folder,
    // Its own group, to stop also what it started. It can outlive this server.
    detached: true,
    stdio: "ignore",
  });
  return {
    ended: new Promise((resolve) => {
      child.on("error", () => resolve(false));
      child.on("exit", (code) => resolve(code === 0));
    }),
    stop() {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        // It just ended.
      }
    },
  };
}

export type Updates = NonNullable<ReturnType<typeof openUpdates>>;

// Only the live release can be updated. A server started from a workspace has none.
export function openUpdates({
  readMain,
  limits,
  start = startJob,
  prepare = startPreparation,
  dbPath,
  publicOrigin,
  folder = join(homedir(), ".ducky"),
  app = fileURLToPath(new URL("..", import.meta.url)),
}: {
  readMain: () => Promise<MainCommit[]>;
  limits?: Pick<AllLimits, "level">;
  start?: (folder: string, args: string[]) => Promise<unknown>;
  prepare?: (folder: string, args: string[]) => Preparation;
  dbPath: string;
  publicOrigin?: string;
  folder?: string;
  app?: string;
}) {
  const current = linked(folder, "current");
  if (!current) return;
  const root = join(folder, "releases", current);
  try {
    if (realpathSync(root) !== realpathSync(app)) return;
  } catch {
    return;
  }
  const live = current;
  const gateway = gitId(join(root, "deploy/gateway"));
  const main = cached(readMain, 120);
  let sending = 0;
  let starting = false;
  let preparation: { commit: string; stop(): void } | undefined;

  // The script of the live release, for the job and for a preparation.
  const script = (type: string, commit: string, date?: string) => [
    join(realpathSync(root), "deploy/release.mjs"),
    ...[type, commit, ...(date ? [date] : [])],
  ];

  function stopPreparation() {
    const stopped = preparation;
    preparation = undefined;
    stopped?.stop();
  }

  // Gets the files, the packages and the page, so that the update only restarts.
  function prepareOffer(offer: NonNullable<UpdateStatus["offer"]>) {
    const { commit, date } = offer;
    const run = lastRun();
    if (starting || run?.active || offer.ready || offer.commands) return;
    if (preparation?.commit === commit || preparationFailed(folder, commit))
      return;
    if (run?.step === "failed" && run.commit === commit) return;
    if (limits && limits.level() !== "normal") return;
    stopPreparation();
    const { ended, stop } = prepare(folder, script("prepare", commit, date));
    const own = { commit, stop };
    preparation = own;
    ended
      .then((worked) => {
        // Ducky stopped it for another version.
        if (preparation !== own) return;
        preparation = undefined;
        if (!worked) recordFailedPreparation(folder, commit);
      })
      // On a full disk, Ducky goes on and tries again.
      .catch(() => {});
  }

  function lastRun(): UpdateStatus["run"] {
    const run = readProgress(folder);
    if (!run) return;
    if (finished(run.step)) return { ...run, active: false };
    const lock = lockReleases(folder);
    lock?.close();
    // The job needs a moment to start and take the lock.
    const recent = Date.now() - Date.parse(run.at) < 30_000;
    if (!lock || (run.step === "start" && recent))
      return { ...run, active: true };
    // It may have finished since the first read.
    const now = readProgress(folder);
    if (now && finished(now.step)) return { ...now, active: false };
    return {
      ...run,
      step: "failed",
      during: run.step,
      message: `The update stopped before the end. ${short(live)} is live.`,
      active: false,
    };
  }

  function describe(commits: MainCommit[]) {
    const known = commits.find((c) => c.commit === live);
    const date = releaseDate(folder, live) ?? known?.date;
    // A commit that was released from this Mac may not be on main.
    const newer = known
      ? commits.slice(0, commits.indexOf(known))
      : commits.filter((c) => !date || Date.parse(c.date) > Date.parse(date));
    const index = newer.findIndex((c) => c.ci === "passed");
    const found = newer[index];
    const brought = new Map(
      newer.slice(index).map((c) => [c.url ?? c.commit, c]),
    );
    const head = newer[0];
    return {
      live: { commit: live, date },
      held:
        head && head.ci !== "passed"
          ? { commit: head.commit, ci: head.ci }
          : undefined,
      offer: found && {
        commit: found.commit,
        date: found.date,
        changes: [...brought.values()].map(({ title, url }) => ({
          title,
          url,
        })),
        gateway: found.gateway !== gateway,
        commands:
          found.services === installedServices(folder)
            ? undefined
            : servicesCommands(publicOrigin),
        ready: isReady(folder, found.commit) || undefined,
      },
    };
  }

  // With few points left, a page shows the last answer.
  function readCommits(needed: boolean) {
    const known = main.peek();
    return known && !needed && limits?.level() === "reserve" ? known : main();
  }

  async function status(needed = false): Promise<UpdateStatus> {
    const run = lastRun();
    const base = {
      live: { commit: live, date: releaseDate(folder, live) },
      run,
      sending,
    };
    // The release script and the page ask often during a run, so do not wait for the code
    // service. Only an update of the same version waits for the preparation.
    if (run?.active)
      return {
        ...base,
        preparing: preparation?.commit === run.commit || undefined,
      };
    const preparing = () => (preparation ? true : undefined);
    const before = linked(folder, "previous");
    const previous =
      before && before !== live
        ? {
            commit: before,
            date: releaseDate(folder, before),
            restores: copyNeeded(dbPath, before),
            services: otherServices(folder, before) || undefined,
          }
        : undefined;
    try {
      const found = describe(await readCommits(needed));
      if (found.offer) prepareOffer(found.offer);
      return { ...base, previous, ...found, preparing: preparing() };
    } catch {
      return {
        ...base,
        previous,
        preparing: preparing(),
        problem:
          "Ducky cannot check for updates. Check your connection and gh auth status.",
      };
    }
  }

  return {
    status,
    lastRun,
    // Marks a request that a restart must wait for. Refused once the restart began.
    hold() {
      const run = lastRun();
      if (run?.active && run.step === "restart") return;
      sending++;
      return () => void sending--;
    },
    // Resolves with the reason when it does not start.
    async begin({ type, commit }: UpdateRequest) {
      const busy = "An update is already running.";
      if (starting) return busy;
      starting = true;
      try {
        const now = await status(true);
        // A release from the terminal may have started since.
        if (now.run?.active || lastRun()?.active) return busy;
        const target = type === "update" ? now.offer : now.previous;
        if (target?.commit !== commit)
          return "This version is not offered any more. Check Updates again.";
        if (now.offer?.commands && type === "update")
          return "This update changes the macOS services. Install it on your Mac.";
        // A preparation of this version goes on, and the update waits for it.
        if (type === "update" && preparation?.commit !== commit)
          stopPreparation();
        writeProgress(folder, commit, "start");
        try {
          const date = type === "update" ? target.date : undefined;
          await start(folder, script(type, commit, date));
        } catch {
          const message = "macOS did not start the update. Nothing changed.";
          writeProgress(folder, commit, "failed", {
            message,
            during: "start",
          });
          return message;
        }
      } finally {
        starting = false;
      }
    },
  };
}
