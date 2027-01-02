// Makes a commit of main the live Ducky on this Mac, returns to the previous
// one, or restores a copy of the database. The terminal and the page both use it.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  appendFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { constants, homedir, setPriority } from "node:os";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import {
  ownRepository,
  readMain,
  repositoryUrl,
} from "../services/github/main.ts";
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
  lockBuild,
  lockReleases,
  otherServices,
  readProgress,
  releaseRepository,
  gatewayCommands,
  servicesCommands,
  updateLabel,
  writeProgress,
} from "../server/storage/release.ts";
import { giveCurl } from "../before/return.ts";
import { fitOnePlan, pauseForReturn } from "../server/storage/starts-return.ts";
import { openSettings, settingsFile } from "../server/storage/settings.ts";
import {
  gatewayNote,
  repositoryName,
  sameRepository,
} from "../shared/schema/updates.ts";
import { said } from "../shared/words.ts";
import { askSocket } from "../command/service.ts";
import { doorsOf } from "../command/doors.ts";
import { runningPort } from "./port.mjs";
import { manager } from "./service.mjs";
import {
  dashboardIn,
  labels,
  live,
  isLoaded,
  readService as readFile,
  stillSending,
  writeDashboard,
} from "./services.mjs";
import { followTunnel } from "./tunnel.mjs";

const releases = join(live, "releases");
const ready = join(live, "ready");
// A busy Mac can need minutes to start Ducky.
const seconds = Number(process.env.DUCKY_RELEASE_SECONDS || 180);
const waitSeconds = Number(process.env.DUCKY_RELEASE_WAIT_SECONDS || 600);
// A connection that never answers would hold the lock, and block the next update.
const prepareSeconds = Number(process.env.DUCKY_PREPARE_SECONDS || 600);

const usage =
  "Usage: npm run release [-- latest <owner/name> | -- local | -- rollback | -- restore <copy>]";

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
// The hook of `server/says.ts` does not load here.
const worded = process.platform === "linux" ? said : (text) => text;
const tell = (text, print = console.log) => print(worded(text));

let commit;
let step = "start";
// The end of what the step printed, and the tests that failed. Only update.log gets
// them, because they can have private names.
let output = [];
const tests = [];

function enter(next) {
  step = next;
  output = [];
  // A preparation is not an update.
  if (!background) writeProgress(live, commit, step);
}

function keep(text) {
  const lines = stripVTControlCharacters(text).trimEnd().split("\n");
  output = [...output, ...lines.map((line) => line.slice(0, 500))].slice(-20);
}

// Call it before another start, which has its own output.
function factsOf(error) {
  if (!(error instanceof Problem)) keep(String(error.stderr || error.message));
  return { output, tests: tests.length ? tests : undefined, ...error.facts };
}

async function npm(cwd, ...args) {
  const child = spawn("npm", args, {
    cwd,
    stdio: ["ignore", "pipe", "pipe"],
    env:
      process.platform === "linux"
        ? { ...process.env, DUCKY_WORDS: "computer" }
        : process.env,
  });
  for (const name of ["stdout", "stderr"])
    createInterface({ input: child[name] }).on("line", (line) => {
      process[name].write(line + "\n");
      const failed = line.match(/^Failed test: (.+)/)?.[1];
      if (failed) tests.push(failed.slice(0, 500));
      else keep(line);
    });
  const [code] = await once(child, "close");
  if (code !== 0) throw new Problem("npm failed, and its output says why.");
}

const binary = { encoding: "buffer", maxBuffer: Infinity };

const linked = (name) => linkedIn(live, name);
function point(name, commit) {
  const draft = join(live, name + ".new");
  rmSync(draft, { force: true });
  symlinkSync(join("releases", commit), draft);
  renameSync(draft, join(live, name));
}

function readService() {
  const service = readFile("server");
  if (!service)
    throw new Problem("Run npm run setup first. It installs the service.");
  if (service.cwd !== join(live, "current"))
    throw new Problem(
      "The service does not start from ~/.ducky/current. Run npm run setup again.",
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
  return { commit, date, files, checks: true };
}

// Where the updates come from.
function source() {
  try {
    const { updates } = openSettings(
      settingsFile(database(readService())),
    ).read();
    return updates?.repository ?? ownRepository;
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem(`${error.message} Nothing changed.`);
  }
}

const fromGitHub = (commit, date, repository = source()) => ({
  commit,
  date,
  repository,
  files: () =>
    run("gh", ["api", `repos/${repository}/tarball/${commit}`], {
      ...binary,
      // Nothing else runs meanwhile, so the timer of `prepare` cannot stop it.
      timeout: background ? prepareSeconds * 1000 : undefined,
      killSignal: "SIGKILL",
    }),
  // GitHub puts the files in a folder.
  unpack: ["-xz", "--strip-components=1"],
});

// What npm started can still write there after a kill.
const remove = (folder) =>
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });

async function readGitHub(repository) {
  try {
    return await readMain(read, repository);
  } catch {
    throw new Problem(
      "GitHub does not answer. Check your connection and gh auth status. Nothing changed.",
    );
  }
}

async function latestPassed(named) {
  if (named && !repositoryName.safeParse(named).success)
    throw new Problem(usage);
  const repository = named ?? source();
  const current = linked("current");
  const from = current && releaseRepository(live, current);
  const other = !!from && !sameRepository(from, repository);
  if (other && !named)
    throw new Problem(
      `This is the first version from ${repository}. It can run any code on this Mac. Nothing changed. To install it: npm run release -- latest ${repository}`,
    );
  const main = await readGitHub(repository);
  const found = main.find((c) => c.ci === "passed");
  if (!found)
    throw new Problem(
      "No recent commit of main passed its CI. Nothing changed. In an emergency, npm run release -- local installs your local commit.",
    );
  if (found !== main[0])
    tell(
      `${short(main[0].commit)} is newer, but its CI ${{ pending: "is running", failed: "failed", none: "has no result" }[main[0].ci]}.`,
    );
  const elsewhere =
    other || !sameRepository(repository, ownRepository)
      ? { repository, url: repositoryUrl(repository) }
      : undefined;
  const services = installedServices(live);
  if (services && services !== found.services)
    throw new Problem(
      [
        `${short(found.commit)} changes the macOS services. Nothing changed. Run these commands in the Ducky folder:`,
        ...servicesCommands(elsewhere),
      ].join("\n"),
    );
  const gateway = join(live, "current/deploy/gateway");
  if (existsSync(gateway) && gitId(gateway) !== found.gateway)
    tell([gatewayNote, ...gatewayCommands(elsewhere)].join("\n"));
  return fromGitHub(found.commit, found.date, repository);
}

// Says when a version was made and where it comes from. What is not given stays.
function describe(folder, facts) {
  const file = join(folder, "release.json");
  const known = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const given = Object.entries(facts).filter(([, value]) => value);
  writeFileSync(
    file + ".new",
    JSON.stringify({ ...known, ...Object.fromEntries(given) }),
  );
  renameSync(file + ".new", file);
}

// A folder of `ready` or `releases` gets its commit as a name only when it is complete.
async function build({ date, repository, files, unpack = ["-x"], checks }) {
  if (existsSync(join(releases, commit))) return;
  enter("start");
  // This can wait for a preparation, and then use it. The lock lasts until this process
  // ends, so nothing removes the version before it is live.
  building = lockBuild(live, background ? 5000 : waitSeconds * 1000);
  if (!building) {
    if (background) return;
    throw new Problem(
      "Another version is still being prepared. Nothing changed. Try again later.",
    );
  }
  for (const folder of [ready, releases])
    mkdirSync(folder, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(ready))
    if (name !== commit) remove(join(ready, name));
  if (existsSync(join(ready, commit))) return;
  tell(`Building ${short(commit)}`);
  const draft = mkdtempSync(join(ready, ".new-"));
  const attempt = async (next, problem, work) => {
    enter(next);
    try {
      await work();
    } catch (error) {
      throw new Problem(
        `${problem} ${short(commit)}. Nothing changed.`,
        factsOf(error),
      );
    }
  };
  try {
    await attempt("download", "Ducky could not get the files of", () =>
      run("tar", unpack, { cwd: draft, input: files() }),
    );
    await attempt(
      "install",
      "Ducky could not install the dependencies of",
      () => npm(draft, "ci", "--prefer-offline", "--no-audit", "--no-fund"),
    );
    const problem = checks
      ? "The checks or the build failed for"
      : "The build failed for";
    await attempt("check", problem, async () => {
      // CI ran the checks of a commit of main. Without Git in this folder, `check`
      // runs every test.
      await npm(draft, "run", checks ? "check" : "build");
      await npm(draft, "prune", "--omit=dev", "--no-audit", "--no-fund");
      describe(draft, { date, repository });
      renameSync(draft, join(ready, commit));
    });
  } finally {
    remove(draft);
  }
}

// The server asks for it, so that an update has only the restart left. Another release
// can start meanwhile, and waits for it only to build.
async function prepare(wanted, date, repository) {
  const free = lockReleases(live);
  free?.close();
  if (!free) return;
  setPriority(constants.priority.PRIORITY_LOW);
  // Here and not in the server, which can restart before the end. The server gives this
  // process its own group, so this also stops npm and what it started.
  setTimeout(() => process.kill(0, "SIGKILL"), prepareSeconds * 1000).unref();
  commit = wanted;
  await build(fromGitHub(wanted, date, repository));
}

// A version from before the dashboard has one service, which also serves the page.
const hasDashboard = (commit) =>
  existsSync(dashboardIn(join(releases, commit)));

const processOf = async (label) => (await manager.state(label))?.pid;
async function stop() {
  await manager.stop(labels.dashboard);
  await manager.stop(labels.server);
}

const portOf = (service) => service.env.DUCKY_PORT ?? 4179;

// Ducky refuses new launches and messages from this step on. Waits for those
// that it is still sending. A release older than this rule reports none.
async function quiet(service) {
  enter("restart");
  const state = await manager.state(labels.server);
  const port = runningPort(state) ?? portOf(service);
  const before = linked("current");
  const read = async () => {
    const signal = AbortSignal.timeout(5000);
    if (before && hasDashboard(before)) {
      // The one that runs can have another database than the file says now.
      const { DUCKY_DB } = state?.env ?? service.env;
      const socket = doorsOf(DUCKY_DB || undefined).command;
      return askSocket({ path: "/api/update", signal, socket });
    }
    const url = `http://127.0.0.1:${port}/api/update`;
    const response = await fetch(url, { signal });
    return { ok: response.ok, text: await response.text() };
  };
  const until = Date.now() + waitSeconds * 1000;
  while (Date.now() < until) {
    try {
      const { ok, text } = await read();
      if (!ok || !JSON.parse(text)?.sending) return;
    } catch (error) {
      if (error.name !== "TimeoutError") return;
    }
    await sleep(500);
  }
  throw new Problem(
    "A launch or a message did not finish, so Ducky did not restart. Nothing changed.",
    { exitCode: stillSending },
  );
}

// The old server is gone before the new one starts, so an answer is the new one's.
async function start(commit, service) {
  await stop();
  const logs = [service.log ?? "", join(live, "dashboard.log")]
    .filter((log) => existsSync(log))
    .map((log) => ({ log, from: statSync(log).size }));
  point("current", commit);
  const names = hasDashboard(commit)
    ? [labels.server, labels.dashboard]
    : [labels.server];
  // Before the server starts, which runs a dashboard itself when it has no service.
  if (hasDashboard(commit)) await writeDashboard(service.env);
  else await manager.forget(labels.dashboard);
  for (const label of names) await manager.start(label);
  const port = portOf(service);
  const page = readFileSync(join(live, "current/dist/index.html"), "utf8");
  const overview = hasDashboard(commit)
    ? "/api/page/overview"
    : "/api/snapshot";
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
  const first = new Map();
  let goneAt;
  do {
    let isGone = false;
    for (const label of names) {
      const id = await processOf(label);
      if (id && !first.has(label)) first.set(label, id);
      isGone ||= !id || id !== first.get(label);
    }
    // macOS starts a process again after a crash, but that rarely helps.
    goneAt = isGone ? (goneAt ?? Date.now()) : undefined;
    until = Math.min(
      began + seconds * 1000,
      (goneAt ?? Infinity) + (seconds * 1000) / 4,
    );
    try {
      const shown = await read("/");
      if (shown.text !== page) request = "GET / answered with another version";
      else if ((await read(overview)).ok) return;
    } catch {
      // It is still starting.
    }
    await sleep(500);
    // A shorter try would hide what the last one met.
  } while (until - Date.now() > 500);
  const waited = Math.round((Date.now() - began) / 1000);
  for (const { log, from } of logs)
    for await (const line of createInterface({
      input: createReadStream(log, { start: from }),
    }))
      keep(line);
  throw new Problem(
    `${short(commit)} does not answer. Ducky waited ${waited} s, and the last request was: ${request}.`,
    { waited, request },
  );
}

const database = (service) =>
  (service.env.DUCKY_DB ?? "~/.ducky/projects.sqlite").replace(
    /^~\//,
    () => homedir() + "/",
  );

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
  await quiet(service);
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
    } catch (error) {
      throw new Problem(
        "The database could not be copied. Nothing changed.",
        factsOf(error),
      );
    }
  // Otherwise its copy can be old, and Ducky would lose what changed since.
  const copyIsNew = before !== commit || resumed;
  // Only a rollback warns about an older copy, and only when the format changed.
  const mayUseCopy = isRollback && copyNeeded(db, commit);
  if (!existsSync(join(releases, commit)))
    renameSync(join(ready, commit), join(releases, commit));
  if (good) point("previous", good);
  let note;
  try {
    if (isRollback) {
      await stop();
      pauseForReturn(db);
      // A release without this file knows one plan for each project.
      const own = "server/storage/starts-return.ts";
      if (!existsSync(join(releases, commit, own))) fitOnePlan(db);
      if (!hasDashboard(commit)) giveCurl(db);
    }
    note = await (mayUseCopy ? startAgain : start)(commit, service);
  } catch (error) {
    if (!good) throw error;
    const facts = factsOf(error);
    const why =
      error instanceof Problem
        ? error.message
        : `${short(commit)} does not start.`;
    let used;
    let unpaused;
    try {
      await stop();
      // After a rollback that failed, the pause is there already.
      if (!isRollback)
        try {
          pauseForReturn(db);
        } catch {
          unpaused = true;
        }
      // A start on a database that it cannot read only takes time. A copy that cannot be
      // compared with a broken database pauses by itself.
      used = await (copyIsNew && (unpaused || outgrown(db, good))
        ? startOn(releaseCopy(good), good, service)
        : startAgain(good, service));
    } catch (second) {
      if (!(second instanceof Problem)) throw second;
      throw new Problem(`${why} ${second.message}`, facts);
    }
    if (unpaused && !used)
      used = "Ducky could not pause the planned starts. Check them now.";
    if (older) point("previous", older);
    throw new Problem(
      [
        why,
        `${short(good)} is live again. Read ~/.ducky/update.log and ~/.ducky/server.log.`,
        used,
      ]
        .filter(Boolean)
        .join(" "),
      { ...facts, wentBack: !isRollback || undefined },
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
  await quiet(service);
  finishAnyway();
  try {
    return await startOn(copy, commit, service);
  } catch (error) {
    const facts = factsOf(error);
    await start(commit, service);
    throw new Problem(
      `${short(commit)} cannot use ${copy}. The database is as it was.`,
      facts,
    );
  }
}

// Only setup asks for it. It must also work after an installation that broke, so a missing
// file or version is no problem.
async function stopServices() {
  commit = linked("current");
  if (commit && (await isLoaded(labels.server))) {
    let service;
    try {
      service = readFile("server");
    } catch {
      // Nobody can read it, and it goes.
    }
    const { DUCKY_PORT } = process.env;
    await quiet(service ?? { env: DUCKY_PORT ? { DUCKY_PORT } : {} });
  }
  finishAnyway();
  for (const label of Object.values(labels)) await manager.stop(label);
  if (commit) writeProgress(live, commit, "done");
  tell("Ducky is stopped.");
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
      tell(
        "This release was made for another version of the macOS services. The current services stay.",
      );
    return { commit };
  },
  // Only setup asks for these two.
  restart() {
    const commit = linked("current");
    if (!commit)
      throw new Problem("No version is installed. Run npm run setup.");
    return { commit };
  },
  stop: stopServices,
  restore(copy) {
    const folder = backupFolder(database(readService()));
    const copies = existsSync(folder) ? readdirSync(folder).sort() : [];
    if (!copies.includes(copy))
      throw new Problem([usage, "Copies:", ...copies].join("\n"));
    return { commit: linked("current") };
  },
};

// The next update does not erase it.
function keepFailure(message, { waited, request, output, tests }) {
  const at = new Date().toISOString();
  const what = { at, command, commit, step, message };
  const line = { ...what, waited, request, output, tests };
  appendFileSync(join(live, "update.log"), JSON.stringify(line) + "\n", {
    mode: 0o600,
  });
}

async function restart(commit, service) {
  await quiet(service);
  finishAnyway();
  await start(commit, service);
}

async function change(...rest) {
  const service = readService();
  const before = linked("current");
  const target = await commands[command](...rest);
  commit = target.commit;
  if (target.files) await build(target);
  // The same commit can have been prepared from the other repository.
  if (target.repository)
    describe(
      join(existsSync(join(releases, commit)) ? releases : ready, commit),
      { date: target.date, repository: target.repository },
    );
  const done = await (command === "restore"
    ? useCopy(rest[0], commit, service)
    : command === "restart"
      ? restart(commit, service)
      : activate(commit, service, command === "rollback"));
  // Only now, because a version that fails must not move it.
  const tunnel = await followTunnel({
    version: join(releases, commit),
    before: before && join(releases, before),
    env: service.env,
  });
  const note = [done, tunnel].filter(Boolean).join(" ") || undefined;
  writeProgress(live, commit, "done", { message: note && worded(note) });
  tell([`${short(commit)} is live.`, note].filter(Boolean).join("\n"));
}

const [command = "latest", ...rest] = process.argv.slice(2);
const background = command === "prepare";
let lock;
let building;
try {
  if (!background && !Object.hasOwn(commands, command))
    throw new Problem(usage);
  mkdirSync(live, { recursive: true, mode: 0o700 });
  if (background) await prepare(...rest);
  else {
    lock = lockReleases(live, 5000);
    if (!lock)
      throw new Problem("Another release is running. Nothing changed.");
    if (command === "update" || command === "rollback") [commit] = rest;
    if (command === "stop") await stopServices();
    else await change(...rest);
  }
} catch (error) {
  const known = error instanceof Problem;
  if (commit && (lock || background)) {
    const message = worded(
      known ? error.message : "The release stopped because of an error.",
    );
    const facts = factsOf(error);
    if (lock)
      writeProgress(live, commit, "failed", {
        message,
        during: step,
        wentBack: facts.wentBack,
      });
    keepFailure(message, facts);
  }
  if (!known) throw error;
  tell(error.message, console.error);
  process.exitCode = error.facts?.exitCode ?? 1;
} finally {
  if (lock) {
    // The Mac must not run a finished update again when it restarts.
    await manager.forget(updateLabel);
    lock.close();
  }
}
