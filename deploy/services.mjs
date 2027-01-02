// The services of Ducky: their names, their files and their variables. Nothing else writes
// them. `service.mjs` gives them to the system. `mac-services.mjs` did it for older versions,
// which compare that file with their own.
import { homedir } from "node:os";
import { join } from "node:path";
import { doorsOf } from "../command/doors.ts";
import { manager } from "./service.mjs";

// In the order of a stop: the dashboard asks the server.
export const labels = {
  dashboard: "local.ducky.dashboard",
  server: "local.ducky.server",
  tunnel: "local.ducky.tunnel",
};
export const live = join(homedir(), ".ducky");
// `npm run release` puts the live version there.
const current = join(live, "current");

export const key = join(homedir(), ".ssh", "ducky_tunnel");

// How `release.mjs` ends when a launch or a message did not finish, so it stopped nothing.
export const stillSending = 3;

export const files = () => ({
  dashboard: manager.fileOf(labels.dashboard),
  server: manager.fileOf(labels.server),
  tunnel: manager.fileOf(labels.tunnel),
});

// What the file of a service says. Undefined without a file.
export const readService = (name) => manager.read(labels[name]);

export const isLoaded = async (label) =>
  (await manager.state(label)) !== undefined;

const write = (name, cwd, args, env = {}) =>
  manager.write({
    ...{ label: labels[name], args, cwd, env },
    log: join(live, name + ".log"),
    keep: true,
  });

const passed = [
  "DUCKY_ORCHESTRATORS",
  "DUCKY_DB",
  "DUCKY_PORT",
  "DUCKY_ASANA_WORKSPACE",
  "DUCKY_PUBLIC_ORIGIN",
  "ORCA_CLI_COMMAND",
];

// npm adds these for a script. They are in a folder that can go.
const isOfNpm = (folder) =>
  /(^|\/)(node_modules\/\.bin|node-gyp-bin)\/?$/.test(folder);

// The PATH of a terminal, for a service.
export const pathFor = (path = "") =>
  path
    .split(":")
    .filter((folder) => folder && !isOfNpm(folder))
    .join(":");

// The variables of the server: those that its file has, then those that are given now. A
// secret is never one of them, because the file is not made for it.
export function serverEnv(old, given) {
  const all = {
    ...old,
    ...Object.fromEntries(
      passed.flatMap((name) => (given[name] ? [[name, given[name]]] : [])),
    ),
    PATH: pathFor(given.PATH),
  };
  return Object.fromEntries(
    Object.entries(all).filter(([name]) => !name.startsWith("ASANA_")),
  );
}

export const writeServer = (env) =>
  write(
    "server",
    current,
    [
      process.execPath,
      // There, the first process is the server itself, because systemd stops only that one.
      ...(process.platform === "linux"
        ? ["--import", "tsx", "--import", "./server/says.ts"]
        : [join(current, "node_modules/tsx/dist/cli.mjs")]),
      "server/index.ts",
    ],
    env,
  );

// What a version has when its page is apart from its server.
export const dashboardIn = (folder) =>
  join(folder, "dist/command/dashboard.mjs");

// Only a return to an older version needs `DUCKY_REMOTE_PORT`.
const ofDashboard = ["DUCKY_PORT", "DUCKY_REMOTE_PORT", "DUCKY_PUBLIC_ORIGIN"];

// From the variables of the server, which is the one that the owner sets up.
export const writeDashboard = (env) =>
  write("dashboard", current, [process.execPath, dashboardIn(current)], {
    ...Object.fromEntries(
      ofDashboard.flatMap((name) => (env[name] ? [[name, env[name]]] : [])),
    ),
    DUCKY_DASHBOARD_SOCKET: doorsOf(env.DUCKY_DB || undefined).dashboard,
  });
