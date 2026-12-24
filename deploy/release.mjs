// Makes a commit of this repository the live Ducky on this Mac, returns to the
// previous one, or restores a copy of the database.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { backUp, backupFolder, restore } from "../server/storage/backups.ts";

const label = "local.ducky.server";
const domain = "gui/" + process.getuid();
const plist = join(homedir(), "Library", "LaunchAgents", label + ".plist");
const live = join(homedir(), ".ducky");
const releases = join(live, "releases");
const seconds = Number(process.env.DUCKY_RELEASE_SECONDS || 60);

const usage = "Usage: npm run release [-- rollback | -- restore <copy>]";

class Problem extends Error {}
const run = (command, args, options) =>
  execFileSync(command, args, { encoding: "utf8", ...options });
const short = (commit) => commit.slice(0, 7);

// "current" is the live release. "previous" is the one a rollback returns to.
function linked(name) {
  try {
    return basename(readlinkSync(join(live, name)));
  } catch {
    return;
  }
}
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

function build() {
  const top = run("git", ["rev-parse", "--show-toplevel"]).trim();
  if (run("git", ["status", "--porcelain"], { cwd: top }).trim())
    throw new Problem("Commit your changes first. A release is a commit.");
  const commit = run("git", ["rev-parse", "HEAD"], { cwd: top }).trim();
  const folder = join(releases, commit);
  if (existsSync(folder)) return commit;
  console.log(`Building and checking ${short(commit)}`);
  mkdirSync(releases, { recursive: true, mode: 0o700 });
  // The commit gets its folder only when it is complete.
  const draft = mkdtempSync(join(releases, ".new-"));
  try {
    const files = run("git", ["archive", "HEAD"], {
      cwd: top,
      encoding: "buffer",
      maxBuffer: Infinity,
    });
    run("tar", ["-x"], { cwd: draft, input: files });
    const npm = (...args) => run("npm", args, { cwd: draft, stdio: "inherit" });
    npm("ci", "--prefer-offline", "--no-audit", "--no-fund");
    npm("run", "check");
    npm("prune", "--omit=dev", "--no-audit", "--no-fund");
    renameSync(draft, folder);
  } catch {
    throw new Problem(`${short(commit)} is not ready. Nothing changed.`);
  } finally {
    rmSync(draft, { recursive: true, force: true });
  }
  return commit;
}

const loaded = () => {
  try {
    run("launchctl", ["print", `${domain}/${label}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

async function stop() {
  if (!loaded()) return;
  run("launchctl", ["bootout", `${domain}/${label}`], { stdio: "ignore" });
  while (loaded()) await sleep(200);
}

// The old server is gone before the new one starts, so an answer is the new one's.
async function start(commit, service) {
  await stop();
  point("current", commit);
  run("launchctl", ["bootstrap", domain, plist], { stdio: "ignore" });
  const port = service.EnvironmentVariables?.DUCKY_PORT ?? 4179;
  const page = readFileSync(join(live, "current/dist/index.html"), "utf8");
  const until = Date.now() + seconds * 1000;
  const read = (path) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      signal: AbortSignal.timeout(Math.max(1, until - Date.now())),
    });
  while (Date.now() < until) {
    try {
      const shown = await read("/");
      if ((await shown.text()) === page && (await read("/api/snapshot")).ok)
        return;
    } catch {
      // It is still starting.
    }
    await sleep(500);
  }
  throw new Problem(`${short(commit)} does not answer.`);
}

const database = (service) =>
  (
    service.EnvironmentVariables?.DUCKY_DB ?? "~/.ducky/projects.sqlite"
  ).replace(/^~\//, () => homedir() + "/");
// The database as a release left it.
const copyOf = (commit) => `release-${commit}.sqlite`;

// Starts on a copy of the database, or puts the current one back.
async function startOn(copy, commit, service) {
  const db = database(service);
  await stop();
  const replaced = restore(db, copy);
  try {
    await start(commit, service);
  } catch (error) {
    await stop();
    restore(db, basename(replaced));
    throw error;
  }
  console.log(
    `Ducky uses the database copy ${copy}. The replaced one is ${replaced}.`,
  );
}

// A newer release may have changed the database to a format that this one cannot read.
async function startAgain(commit, service) {
  try {
    await start(commit, service);
  } catch (error) {
    const copy = copyOf(commit);
    if (!existsSync(join(backupFolder(database(service)), copy))) throw error;
    await startOn(copy, commit, service);
  }
}

async function activate(commit, service) {
  const before = linked("current");
  const older = linked("previous");
  // After an interrupted release, "current" can already name this commit.
  const good = before === commit ? older : before;
  const db = database(service);
  if (before && existsSync(db))
    try {
      backUp(db, copyOf(before));
    } catch {
      throw new Problem("The database could not be copied. Nothing changed.");
    }
  if (good) point("previous", good);
  try {
    await startAgain(commit, service);
  } catch (error) {
    if (!good) throw error;
    await startAgain(good, service);
    if (older) point("previous", older);
    throw new Problem(
      `${short(commit)} does not answer. ${short(good)} is live again. Read ~/.ducky/server.log.`,
    );
  } finally {
    const kept = [linked("current"), linked("previous")];
    for (const name of readdirSync(releases))
      if (!kept.includes(name))
        rmSync(join(releases, name), { recursive: true, force: true });
    const copies = backupFolder(db);
    for (const name of existsSync(copies) ? readdirSync(copies) : [])
      if (name.startsWith("release-") && !kept.map(copyOf).includes(name))
        rmSync(join(copies, name));
  }
  console.log(`${short(commit)} is live.`);
}

try {
  const [command, copy] = process.argv.slice(2);
  if (command && !["rollback", "restore"].includes(command))
    throw new Problem(usage);
  const service = readService();
  if (command === "restore") {
    const db = database(service);
    const folder = backupFolder(db);
    const copies = existsSync(folder) ? readdirSync(folder).sort() : [];
    if (!copies.includes(copy))
      throw new Problem([usage, "Copies:", ...copies].join("\n"));
    const commit = linked("current");
    try {
      await startOn(copy, commit, service);
    } catch {
      await start(commit, service);
      throw new Problem(
        `${short(commit)} cannot use ${copy}. The database is as it was.`,
      );
    }
  } else if (command) {
    const previous = linked("previous");
    if (!previous || previous === linked("current"))
      throw new Problem("There is no previous release.");
    await activate(previous, service);
  } else await activate(build(), service);
} catch (error) {
  if (!(error instanceof Problem)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
