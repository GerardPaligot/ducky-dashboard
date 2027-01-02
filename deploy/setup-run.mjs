// What `npm run setup` does once `setup.mjs` found everything that is needed. Each function
// gives true when it worked. `release.mjs` does the installation and the restarts.
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { services } from "../services/index.ts";
import { commandFolder, linkState, unlink } from "../server/command-link.ts";
import { expandHome } from "../server/config.ts";
import { Refusal } from "../server/refusal.ts";
import {
  linked,
  lockReleases,
  recordServices,
} from "../server/storage/release.ts";
import {
  launcher as launcherSchema,
  openSettings,
  settingsFile,
} from "../server/storage/settings.ts";
import { writeFile } from "./basics.mjs";
import { manager } from "./service.mjs";
import {
  files,
  isLoaded,
  key,
  labels,
  live,
  readService,
  serverEnv,
  stillSending,
  writeServer,
} from "./services.mjs";
import { endsElsewhere } from "./tunnel.mjs";

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const say = (...lines) => console.log(lines.join("\n"));
const current = join(live, "current");

function no(...lines) {
  console.error(lines.join("\n"));
  return false;
}

// Ctrl-C reaches this process too, and what follows a failure must still run.
function finishAnyway() {
  for (const signal of ["SIGINT", "SIGHUP"]) process.on(signal, () => {});
}

async function exitOf(command) {
  const args = [here("release.mjs"), command];
  const child = spawn(process.execPath, args, { stdio: "inherit" });
  const [code] = await once(child, "close");
  return code;
}

const release = async (command) => (await exitOf(command)) === 0;

// Another release would change the same files. `release.mjs` takes the lock itself.
function isBusy() {
  if (!existsSync(live)) return false;
  const lock = lockReleases(live);
  lock?.close();
  return !lock;
}

const databaseOf = (service) =>
  expandHome(
    service?.env.DUCKY_DB || process.env.DUCKY_DB || "~/.ducky/projects.sqlite",
  );

// The command of the terminal, which Ducky writes again at each start.
function removeCommand(db) {
  try {
    unlink(homedir());
    rmSync(commandFolder(db), { recursive: true, force: true });
  } catch {
    say("The command ducky stays, so remove ~/.local/bin/ducky yourself.");
  }
}

const busy = () => no("An update is running. Nothing changed.");

const unreadable = () =>
  no(
    `Ducky cannot read ${files().server}. Correct it, or remove it and set its variables in .env. Nothing changed.`,
  );

function readServer() {
  try {
    return { service: readService("server") };
  } catch {
    return;
  }
}

// The Mac can stop during a first installation, after this version became the current one. It
// never answered, so it is not one to restart.
async function forgetInterrupted() {
  if (linked(live, "previous") || existsSync(join(live, "services"))) return;
  await manager.stop(labels.dashboard);
  await manager.stop(labels.server);
  rmSync(current, { force: true });
}

const isAtWork = () =>
  no("Another run is at work, so this one changed nothing more.");

async function putBack(old) {
  if (old === undefined) await manager.forget(labels.server);
  else writeFile(files().server, old);
}

// Nothing stopped, so nothing has to start.
async function goOn(old) {
  const lock = lockReleases(live, 5000);
  if (!lock) return isAtWork();
  try {
    await putBack(old);
  } finally {
    lock.close();
  }
  return no("Ducky still runs as before. To try again: npm run setup");
}

// Everything is as before a failed run. Only this file knows if it was the first one.
async function cleanUp(before, old, env) {
  const lock = lockReleases(live, 5000);
  if (!lock) return isAtWork();
  if (before && old !== undefined) {
    lock.close();
    await putBack(old);
    return (await release("restart"))
      ? no("The repair failed. Ducky runs again with the old service.")
      : no("The repair failed. The old service is back, but it does not work.");
  }
  try {
    // First, because the system keeps a service whose file is gone, and starts it again and again.
    await manager.stop(labels.dashboard);
    await manager.stop(labels.server);
    await manager.forget(labels.dashboard);
    // Only the link. The data and the versions stay.
    if (!before) {
      rmSync(current, { force: true });
      removeCommand(databaseOf({ env }));
    }
    await putBack(old);
  } finally {
    lock.close();
  }
  return no(
    "The installation failed, and nothing stays running. Your data stays. To try again: npm run setup",
  );
}

// `orca` is the command of Orca that the setup found, where its name is not enough.
export async function install({ orca } = {}) {
  mkdirSync(live, { recursive: true, mode: 0o700 });
  if (isBusy()) return busy();
  const known = readServer();
  if (!known) return unreadable();
  const file = files().server;
  const old = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  finishAnyway();
  if (linked(live, "current")) await forgetInterrupted();
  const before = linked(live, "current");
  const kept = known.service?.env ?? {};
  const env = serverEnv(kept, {
    ...process.env,
    ORCA_CLI_COMMAND:
      process.env.ORCA_CLI_COMMAND || kept.ORCA_CLI_COMMAND || orca,
  });
  await writeServer(env);
  const names = Object.keys(kept).filter(
    (name) =>
      !["PATH", "DUCKY_REMOTE_PORT"].includes(name) && kept[name] === env[name],
  );
  if (names.length) say(`Kept from the old service: ${names.join(", ")}`);
  const code = await exitOf(before ? "restart" : "latest");
  if (code === stillSending) return goOn(old);
  if (code !== 0) return cleanUp(before, old, env);
  recordServices(live, here("mac-services.mjs"));
  const ready = `Ducky is ready at http://127.0.0.1:${env.DUCKY_PORT ?? 4179}/`;
  if (existsSync(files().tunnel))
    try {
      // `release.mjs` already said what to do with one that ends elsewhere.
      if (!endsElsewhere({ version: current, env })) {
        await manager.stop(labels.tunnel);
        await manager.start(labels.tunnel);
      }
    } catch {
      say(ready);
      return no(
        "The access from other devices did not start. To try again: npm run setup",
      );
    }
  say(ready);
  const { line, problem } = linkState(homedir());
  if (problem) say(line ? `${problem} ${line}` : problem);
  return true;
}

async function isAnyLoaded() {
  for (const label of Object.values(labels))
    if (await isLoaded(label)) return true;
  return false;
}

export async function remove() {
  if (isBusy()) return busy();
  const present = Object.values(files()).filter((file) => existsSync(file));
  const data = existsSync(live)
    ? [`The data of Ducky stays in ${live}. Remove this folder to forget it.`]
    : [];
  if (!present.length && !(await isAnyLoaded())) {
    removeCommand(databaseOf());
    say("Nothing is installed.", ...data);
    return true;
  }
  const db = readServer()?.service?.env.DUCKY_DB ?? process.env.DUCKY_DB;
  if (!(await release("stop")))
    return no("Ducky did not stop, so nothing was removed.");
  for (const label of Object.values(labels)) await manager.forget(label);
  removeCommand(expandHome(db || "~/.ducky/projects.sqlite"));
  say(
    "Ducky is removed.",
    ...(data.length ? data : [`The data of Ducky stays in ${live}.`]),
    ...(db ? [`The database stays at ${expandHome(db)}`] : []),
    ...(existsSync(key)
      ? [
          `The SSH key ${key} stays, and so does its line in ~/.ssh/authorized_keys on your server.`,
        ]
      : []),
    ...(process.platform === "linux"
      ? [
          "The services of your account still start with the computer. To change this: loginctl disable-linger",
        ]
      : []),
  );
  return true;
}

function isProgram(path) {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export async function launcher(folder, path, skill) {
  const able = services.filter((s) => s.launcher).map((s) => s.folder);
  if (!able.includes(folder))
    return no(
      `Only ${able.join(" and ")} can have a launcher. Nothing changed.`,
    );
  let chosen = null;
  if (skill !== undefined) {
    const command = expandHome(path);
    if (!command.startsWith("/") || !isProgram(command))
      return no(
        `${path} is not a program. Give its whole path. Nothing changed.`,
      );
    const checked = launcherSchema.safeParse({ command, skill });
    if (!checked.success)
      return no(`${skill} is not the name of a skill. Nothing changed.`);
    chosen = checked.data;
  }
  if (isBusy()) return busy();
  const known = readServer();
  if (!known) return unreadable();
  const { service } = known;
  // The settings are beside the database that the service uses.
  const db = databaseOf(service);
  mkdirSync(dirname(db), { recursive: true, mode: 0o700 });
  try {
    openSettings(settingsFile(db)).change((now) => ({
      ...now,
      services: {
        ...now.services,
        [folder]: { ...now.services?.[folder], launcher: chosen },
      },
    }));
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return no(error.message);
  }
  say(
    chosen
      ? `Ducky uses ${chosen.command} with the skill ${chosen.skill}.`
      : "Ducky uses the public command.",
  );
  if (!service || !linked(live, "current")) return true;
  finishAnyway();
  return (
    (await release("restart")) ||
    no("The choice is saved, but Ducky did not restart. Run npm run setup.")
  );
}
