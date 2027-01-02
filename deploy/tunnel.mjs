// The tunnel of the paired devices: its service, and where it ends on this computer. That end is
// the socket of the dashboard, or a port for a version from before this socket.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { devicesBeside, doorsOf } from "../command/doors.ts";
import { manager } from "./service.mjs";
import {
  files,
  isLoaded,
  key,
  labels,
  live,
  readService,
} from "./services.mjs";

// The gateway on the server forwards to this port.
const gatewayPort = 4180;
const start = `127.0.0.1:${gatewayPort}:`;
const silence = 20;

export const hasDevicesSocket = (version) =>
  existsSync(join(version, "command/dashboard/devices.ts"));

// SSH reads these signs of a path.
const escaped = (path) => path.replace(/[\\:]/g, "\\$&").replace(/%/g, "%%");

// Without its folder, the version is the one that the next setup installs.
export const endFor = (version, env) =>
  hasDevicesSocket(version) || !existsSync(version)
    ? escaped(devicesBeside(doorsOf(env.DUCKY_DB || undefined).dashboard))
    : `127.0.0.1:${env.DUCKY_REMOTE_PORT || gatewayPort}`;

// The server closes the tunnel when these lines stop, which frees the port
// for the next connection after the Mac sleeps.
// macOS keeps /bin/sh out of Documents, so the tunnel does not start there.
const argsOf = (server, end) => [
  "/bin/sh",
  "-c",
  'while echo; do sleep 5; done | exec /usr/bin/ssh "$@"',
  "tunnel",
  "-T",
  ...[
    "BatchMode=yes",
    "IdentitiesOnly=yes",
    "StrictHostKeyChecking=yes",
    "ExitOnForwardFailure=yes",
    "ConnectTimeout=8",
    "ServerAliveInterval=5",
    "ServerAliveCountMax=3",
  ].flatMap((option) => ["-o", option]),
  "-i",
  key,
  "-R",
  start + end,
  server,
];

const write = (args, { cwd, env, log }) =>
  manager.write({
    ...{ label: labels.tunnel, args, cwd, env, log },
    ...{ keep: true, whole: true },
  });

// Gives the line that the server of the owner needs.
export async function writeTunnel(server, end) {
  mkdirSync(dirname(key), { recursive: true, mode: 0o700 });
  if (!existsSync(key))
    execFileSync("ssh-keygen", [
      ...["-q", "-t", "ed25519", "-N", "", "-C", "ducky-tunnel", "-f", key],
    ]);
  await write(argsOf(server, end), {
    ...{ cwd: live, env: {}, log: join(live, "tunnel.log") },
  });
  const watchdog = `exec bash -c 'while read -r -t ${silence} _; do :; done; kill $PPID'`;
  // permitopen has no "none" here, so it names a port nothing listens on.
  const limits = `restrict,port-forwarding,permitlisten="127.0.0.1:${gatewayPort}",permitopen="127.0.0.1:1",command="${watchdog}"`;
  return `${limits} ${readFileSync(key + ".pub", "utf8").trim()}`;
}

// Somebody else can leave out the address before the port, as in `4180:<end>`.
const endsAt = (args, end) =>
  args.some(
    (text) =>
      text.endsWith(`:${gatewayPort}:${end}`) ||
      text === `${gatewayPort}:${end}`,
  );

function isOfDucky(args) {
  const forward = args.find((text) => text.startsWith(start));
  if (!forward) return false;
  const own = argsOf(args.at(-1), forward.slice(start.length));
  return (
    args.length === own.length && own.every((text, at) => text === args[at])
  );
}

// After a failure it stays stopped. Ducky does not hold its old port any more, so another
// account could open that port and get the requests of the devices, with their cookies.
async function move(known, end) {
  const wasLoaded = await isLoaded(labels.tunnel);
  if (wasLoaded) await manager.stop(labels.tunnel);
  await write(argsOf(known.args.at(-1), end), known);
  if (wasLoaded) await manager.start(labels.tunnel);
}

// The tunnel ends at what this version does not open, so nobody may start it.
export function endsElsewhere({ version, env }) {
  const { args } = readService("tunnel");
  return (
    args.some((text) => `:${text}`.includes(`:${gatewayPort}:`)) &&
    !endsAt(args, endFor(version, env))
  );
}

const ownChange = (value) =>
  `stop it now, give its option -R this value, then start it again: ${value}`;

// Where the tunnel ended when the owner was last told. Without a service for the tunnel,
// nothing else says that it changed, and a restart is no change.
function isNewEnd(end, isFirstChange) {
  const file = join(homedir(), ".ducky", "tunnel-end");
  const last = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  if (last === end) return false;
  writeFileSync(file, end, { mode: 0o600 });
  return last !== undefined || isFirstChange;
}

// Points the tunnel to what this version opens. Gives a sentence when the owner has to act.
export async function followTunnel({ version, before, env }) {
  try {
    const known = readService("tunnel");
    const end = endFor(version, env);
    const value = start + end;
    if (!known) {
      if (!env.DUCKY_PUBLIC_ORIGIN) return;
      const isFirstChange =
        !!before && hasDevicesSocket(before) !== hasDevicesSocket(version);
      return isNewEnd(end, isFirstChange)
        ? `Ducky has no service for the tunnel of the paired devices. If you have your own, ${ownChange(value)}`
        : undefined;
    }
    if (endsAt(known.args, end)) return;
    if (!isOfDucky(known.args))
      return `The tunnel in ${files().tunnel} is not as Ducky writes it, so it stays. To correct it, ${ownChange(value)}`;
    await move(known, end);
  } catch {
    return "The tunnel of the paired devices could not change. To try again: npm run setup";
  }
}
