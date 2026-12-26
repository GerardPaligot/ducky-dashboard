// Makes a commit of main the live Ducky on this Mac, returns to the previous
// one, or restores a copy of the database. The terminal and the page both use it.
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ownRepository, readMain } from "../server/sources/main.ts";
import { run as read } from "../server/sources/run.ts";
import {
  backUp,
  backupFolder,
  copyNeeded,
  outgrown,
  releaseCopy,
  restore,
} from "../server/storage/backups.ts";
import {
  gitId,
  installedServices,
  linked as linkedIn,
  lockReleases,
  otherServices,
  readProgress,
  servicePlist,
  servicesCommands,
  updateLabel,
  writeProgress,
} from "../server/storage/release.ts";

const label = "local.ducky.server";
const domain = "gui/" + process.getuid();
const plist = servicePlist(label);
const live = join(homedir(), ".ducky");
const releases = join(live, "releases");
// A busy Mac can need minutes to start Ducky.
const seconds = Number(process.env.DUCKY_RELEASE_SECONDS || 180);
const waitSeconds = Number(process.env.DUCKY_RELEASE_WAIT_SECONDS || 600);

const usage =
  "Usage: npm run release [-- local | -- rollback | -- restore <copy>]";

// `facts` is what update.log and the progress keep of it.
class Problem extends Error {
  constructor(message, facts) {
    super(message);
    this.facts = facts;
  }
}
const run = (command, args, options) =>
  execFileSync(command, args, { encoding: "utf8", ...options });
const short = (commit) => commit.slice(0, 7);
const binary = { encoding: "buffer", maxBuffer: Infinity };

const linked = (name) => linkedIn(live, name);
function point(name, commit) {
  const draft = join(live, name + ".new");
  rmSync(draft, { force: true });
  symlinkSync(join("releases", commit), draft);
  renameSync(draft, join(live, name));
}

function readService() {
  if (!existsSync(plist))
    throw new Problem(
      "Run npm run remote:setup first. It creates the service.",
    );
  const service = JSON.parse(
    run("plutil", ["-convert", "json", "-o", "-", plist]),
  );
  if (service.WorkingDirectory !== join(live, "current"))
    throw new Problem(
      "The service does not start from ~/.ducky/current. Run npm run remote:setup again.",
    );
  return service;
}

function localCommit() {
  const top = run("git", ["rev-parse", "--show-toplevel"]).trim();
  if (run("git", ["status", "--porcelain"], { cwd: top }).trim())
    throw new Problem("Commit your changes first. A release is a commit.");
  const [commit, date] = run("git", ["show", "-s", "--format=%H %cI", "HEAD"], {
    cwd: top,
  })
    .trim()
    .split(" ");
  const files = () => run("git", ["archive", "HEAD"], { cwd: top, ...binary });
  return { commit, date, files };
}

const fromGitHub = (commit, date) => ({
  commit,
  date,
  files: () =>
    run("gh", ["api", `repos/${ownRepository}/tarball/${commit}`], {
      ...binary,
      stdio: ["ignore", "pipe", "inherit"],
    }),
  // GitHub puts the files in a folder.
  unpack: ["-xz", "--strip-components=1"],
});

async function readGitHub() {
  try {
    return await readMain(read);
  } catch {
    throw new Problem(
      "GitHub does not answer. Check your connection and gh auth status. Nothing changed.",
    );
  }
}

async function latestPassed() {
  const main = await readGitHub();
  const found = main.find((c) => c.ci === "passed");
  if (!found)
    throw new Problem(
      "No recent commit of main passed its CI. Nothing changed. In an emergency, npm run release -- local installs your local commit.",
    );
  if (found !== main[0])
    console.log(
      `${short(main[0].commit)} is newer, but its CI ${{ pending: "is running", failed: "failed", none: "has no result" }[main[0].ci]}.`,
    );
  const services = installedServices(live);
  if (services && services !== found.services)
    throw new Problem(
      [
        `${short(found.commit)} changes the macOS services. Nothing changed. Run these commands in the Ducky folder, with the address of your server:`,
        ...servicesCommands(
          readService().EnvironmentVariables?.DUCKY_PUBLIC_ORIGIN,
        ),
      ].join("\n"),
    );
  const gateway = join(live, "current/deploy/gateway");
  if (existsSync(gateway) && gitId(gateway) !== found.gateway)
    console.log(
      "This release changes deploy/gateway. The VPS needs its own release.",
    );
  return fromGitHub(found.commit, found.date);
}

function build({ commit, date, files, unpack = ["-x"] }) {
  const folder = join(releases, commit);
  if (existsSync(folder)) return;
  console.log(`Building and checking ${short(commit)}`);
  mkdirSync(releases, { recursive: true, mode: 0o700 });
  // The commit gets its folder only when it is complete.
  const draft = mkdtempSync(join(releases, ".new-"));
  const npm = (...args) => run("npm", args, { cwd: draft, stdio: "inherit" });
  const attempt = (step, problem, work) => {
    writeProgress(live, commit, step);
    try {
      work();
    } catch {
      throw new Problem(`${problem} ${short(commit)}. Nothing changed.`);
    }
  };
  try {
    attempt("download", "Ducky could not get the files of", () =>
      run("tar", unpack, { cwd: draft, input: files() }),
    );
    attempt("install", "Ducky could not install the dependencies of", () =>
      npm("ci", "--prefer-offline", "--no-audit", "--no-fund"),
    );
    attempt("check", "The checks or the build failed for", () => {
      // Without Git in this folder, it runs every test.
      npm("run", "check");
      npm("prune", "--omit=dev", "--no-audit", "--no-fund");
      writeFileSync(join(draft, "release.json"), JSON.stringify({ date }));
      renameSync(draft, folder);
    });
  } finally {
    rmSync(draft, { recursive: true, force: true });
  }
}

// What launchd says of the service. Undefined when it is not loaded.
const printed = () => {
  try {
    return run("launchctl", ["print", `${domain}/${label}`], {
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return;
  }
};
const loaded = () => printed() !== undefined;
const processOf = () => printed()?.match(/^\tpid = (\d+)$/m)?.[1];

async function stop() {
  if (!loaded()) return;
  run("launchctl", ["bootout", `${domain}/${label}`], { stdio: "ignore" });
  while (loaded()) await sleep(200);
}

const portOf = (service) => service.EnvironmentVariables?.DUCKY_PORT ?? 4179;

// Ducky refuses new launches and messages from this step on. Waits for those
// that it is still sending. A release older than this rule reports none.
async function quiet(commit, service) {
  writeProgress(live, commit, "restart");
  const until = Date.now() + waitSeconds * 1000;
  while (Date.now() < until) {
    try {
      const response = await fetch(
        `http://127.0.0.1:${portOf(service)}/api/update`,
        { signal: AbortSignal.timeout(5000) },
      );
      if (!response.ok || !(await response.json())?.sending) return;
    } catch (error) {
      if (error.name !== "TimeoutError") return;
    }
    await sleep(500);
  }
  throw new Problem(
    "A launch or a message did not finish, so Ducky did not restart. Nothing changed.",
  );
}

// The old server is gone before the new one starts, so an answer is the new one's.
async function start(commit, service) {
  await stop();
  point("current", commit);
  run("launchctl", ["bootstrap", domain, plist], { stdio: "ignore" });
  const port = portOf(service);
  const page = readFileSync(join(live, "current/dist/index.html"), "utf8");
  const began = Date.now();
  let until;
  let request;
  const read = async (path) => {
    const asked = Date.now();
    const after = () => `after ${Math.round((Date.now() - asked) / 1000)} s`;
    try {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        signal: AbortSignal.timeout(Math.max(1, until - asked)),
      });
      const text = await response.text();
      request = `GET ${path} answered ${response.status} ${after()}`;
      return { ok: response.ok, text };
    } catch (error) {
      request =
        error.name === "TimeoutError"
          ? `GET ${path} had no answer ${after()}`
          : `GET ${path} failed ${after()} (${error.cause?.code ?? error.name})`;
      throw error;
    }
  };
  let first;
  let goneAt;
  do {
    const id = processOf();
    first ??= id;
    // macOS starts a process again after a crash, but that rarely helps.
    goneAt = id && id === first ? undefined : (goneAt ?? Date.now());
    until = Math.min(
      began + seconds * 1000,
      (goneAt ?? Infinity) + (seconds * 1000) / 4,
    );
    try {
      const shown = await read("/");
      if (shown.text !== page) request = "GET / answered with another version";
      else if ((await read("/api/snapshot")).ok) return;
    } catch {
      // It is still starting.
    }
    await sleep(500);
    // A shorter try would hide what the last one met.
  } while (until - Date.now() > 500);
  const waited = Math.round((Date.now() - began) / 1000);
  throw new Problem(
    `${short(commit)} does not answer. Ducky waited ${waited} s, and the last request was: ${request}.`,
    { waited, request },
  );
}

const database = (service) =>
  (
    service.EnvironmentVariables?.DUCKY_DB ?? "~/.ducky/projects.sqlite"
  ).replace(/^~\//, () => homedir() + "/");

// Starts on a copy of the database, or puts the current one back.
async function startOn(copy, commit, service) {
  const db = database(service);
  await stop();
  const replaced = restore(db, copy);
  try {
    await start(commit, service);
  } catch (error) {
    await stop();
    restore(db, basename(replaced), { tried: true });
    throw error;
  }
  return `Ducky uses the database copy ${copy}. The replaced one is ${replaced}.`;
}

// A newer release may have changed the database to a format that this one cannot read.
async function startAgain(commit, service) {
  try {
    await start(commit, service);
  } catch (error) {
    const copy = releaseCopy(commit);
    if (!existsSync(join(backupFolder(database(service)), copy))) throw error;
    return await startOn(copy, commit, service);
  }
}

// Ctrl-C or a closed terminal must not leave Ducky stopped or half replaced.
function finishAnyway() {
  for (const signal of ["SIGINT", "SIGHUP"]) process.on(signal, () => {});
}

async function activate(commit, service, isRollback) {
  const db = database(service);
  const last = readProgress(live);
  const resumed = last?.commit === commit && last.step === "restart";
  await quiet(commit, service);
  finishAnyway();
  const before = linked("current");
  const older = linked("previous");
  // After an interrupted release, "current" can already name this commit.
  const good = before === commit ? older : before;
  // The database may then have a format that the release cannot read. Keep its copy.
  const keepCopy =
    before === commit || (resumed && before && copyNeeded(db, before));
  if (before && !keepCopy && existsSync(db))
    try {
      backUp(db, releaseCopy(before));
    } catch {
      throw new Problem("The database could not be copied. Nothing changed.");
    }
  // Otherwise its copy can be old, and Ducky would lose what changed since.
  const copyIsNew = before !== commit || resumed;
  // Only a rollback warns about an older copy, and only when the format changed.
  const mayUseCopy = isRollback && copyNeeded(db, commit);
  if (good) point("previous", good);
  let note;
  try {
    note = await (mayUseCopy ? startAgain : start)(commit, service);
  } catch (error) {
    if (!good) throw error;
    const why =
      error instanceof Problem
        ? error.message
        : `${short(commit)} does not start.`;
    let used;
    try {
      await stop();
      // A start on a database that it cannot read only takes time.
      used = await (copyIsNew && outgrown(db, good)
        ? startOn(releaseCopy(good), good, service)
        : startAgain(good, service));
    } catch (second) {
      if (!(second instanceof Problem)) throw second;
      throw new Problem(`${why} ${second.message}`, error.facts);
    }
    if (older) point("previous", older);
    throw new Problem(
      [
        why,
        `${short(good)} is live again. Read ~/.ducky/update.log and ~/.ducky/server.log.`,
        used,
      ]
        .filter(Boolean)
        .join(" "),
      { ...error.facts, wentBack: !isRollback || undefined },
    );
  } finally {
    const kept = [linked("current"), linked("previous")];
    for (const name of readdirSync(releases))
      if (!kept.includes(name))
        rmSync(join(releases, name), { recursive: true, force: true });
    const copies = backupFolder(db);
    for (const name of existsSync(copies) ? readdirSync(copies) : [])
      if (name.startsWith("release-") && !kept.map(releaseCopy).includes(name))
        rmSync(join(copies, name));
  }
  return note;
}

async function useCopy(copy, commit, service) {
  await quiet(commit, service);
  finishAnyway();
  try {
    return await startOn(copy, commit, service);
  } catch (error) {
    await start(commit, service);
    throw new Problem(
      `${short(commit)} cannot use ${copy}. The database is as it was.`,
      error.facts,
    );
  }
}

// Each command finds its commit first, so that the progress names it.
const commands = {
  latest: latestPassed,
  local: localCommit,
  // The page asks for the version that it showed.
  update: fromGitHub,
  rollback(wanted) {
    const commit = wanted ?? linked("previous");
    if (wanted && !existsSync(join(releases, wanted)))
      throw new Problem("This release is gone. Nothing changed.");
    if (!wanted && (!commit || commit === linked("current")))
      throw new Problem("There is no previous release.");
    if (otherServices(live, commit))
      console.log(
        "This release was made for another version of the macOS services. The current services stay.",
      );
    return { commit };
  },
  restore(copy) {
    const folder = backupFolder(database(readService()));
    const copies = existsSync(folder) ? readdirSync(folder).sort() : [];
    if (!copies.includes(copy))
      throw new Problem([usage, "Copies:", ...copies].join("\n"));
    return { commit: linked("current") };
  },
};

// The next update does not erase it.
function keepFailure(command, commit, message, { waited, request } = {}) {
  const at = new Date().toISOString();
  const line = { at, command, commit, message, waited, request };
  appendFileSync(join(live, "update.log"), JSON.stringify(line) + "\n", {
    mode: 0o600,
  });
}

const [command = "latest", ...rest] = process.argv.slice(2);
let lock;
let commit;
try {
  if (!Object.hasOwn(commands, command)) throw new Problem(usage);
  mkdirSync(live, { recursive: true, mode: 0o700 });
  lock = lockReleases(live, 5000);
  if (!lock) throw new Problem("Another release is running. Nothing changed.");
  if (command === "update" || command === "rollback") [commit] = rest;
  const service = readService();
  const target = await commands[command](...rest);
  commit = target.commit;
  if (target.files) build(target);
  const note = await (command === "restore"
    ? useCopy(rest[0], commit, service)
    : activate(commit, service, command === "rollback"));
  writeProgress(live, commit, "done", note);
  console.log([`${short(commit)} is live.`, note].filter(Boolean).join("\n"));
} catch (error) {
  const known = error instanceof Problem;
  if (lock && commit) {
    const message = known
      ? error.message
      : "The release stopped because of an error.";
    writeProgress(live, commit, "failed", message, error.facts?.wentBack);
    keepFailure(command, commit, message, error.facts);
  }
  if (!known) throw error;
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (lock) {
    // The Mac must not run a finished update again when it restarts.
    rmSync(servicePlist(updateLabel), { force: true });
    lock.close();
  }
}
