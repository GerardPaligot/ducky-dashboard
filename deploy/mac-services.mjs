// Prepares remote access on this Mac. It starts nothing and never contacts the server.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { recordServices } from "../server/storage/release.ts";

const [origin, server] = process.argv.slice(2);
if (
  !URL.canParse(origin ?? "") ||
  !origin.startsWith("https://") ||
  new URL(origin).origin !== origin ||
  !/^[\w.-]+@[\w.-]+$/.test(server ?? "")
) {
  console.error(
    "Usage: npm run remote:setup -- https://ducky.example.com user@server",
  );
  process.exit(1);
}

if (!process.env.DUCKY_REPOSITORY) {
  console.error("Set DUCKY_REPOSITORY in .env first.");
  process.exit(1);
}

// The gateway on the server forwards to this port. The Mac may use another one.
const port = 4180;
const localPort = process.env.DUCKY_REMOTE_PORT || String(port);
const silence = 20;
const state = join(homedir(), ".ducky");
// npm run release puts the live release there.
const current = join(state, "current");
const agents = join(homedir(), "Library", "LaunchAgents");
const key = join(homedir(), ".ssh", "ducky_tunnel");
for (const path of [state, agents, dirname(key)])
  mkdirSync(path, { recursive: true, mode: 0o700 });
if (!existsSync(key))
  execFileSync("ssh-keygen", [
    ...["-q", "-t", "ed25519", "-N", "", "-C", "ducky-tunnel", "-f", key],
  ]);

const escape = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const string = (text) => `<string>${escape(text)}</string>`;
function agent(name, cwd, args, env = {}) {
  const label = "local.ducky." + name;
  const log = string(join(state, name + ".log"));
  const path = join(agents, label + ".plist");
  writeFileSync(
    path,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${string(label)}
  <key>ProgramArguments</key><array>${args.map(string).join("")}</array>
  <key>EnvironmentVariables</key><dict>${Object.entries(env)
    .map(([k, v]) => `<key>${escape(k)}</key>${string(v)}`)
    .join("")}</dict>
  <key>WorkingDirectory</key>${string(cwd)}
  <key>StandardOutPath</key>${log}
  <key>StandardErrorPath</key>${log}
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
</dict>
</plist>
`,
    { mode: 0o600 },
  );
  execFileSync("plutil", ["-lint", "-s", path]);
  return path;
}

const passed = [
  "DUCKY_REPOSITORY",
  "DUCKY_ORCHESTRATORS",
  "DUCKY_DB",
  "DUCKY_PORT",
  "DUCKY_ASANA_WORKSPACE",
  "ORCA_CLI_COMMAND",
];
const paths = [
  agent(
    "server",
    current,
    [
      process.execPath,
      join(current, "node_modules/tsx/dist/cli.mjs"),
      "server/index.ts",
    ],
    {
      PATH: process.env.PATH,
      DUCKY_PUBLIC_ORIGIN: origin,
      DUCKY_REMOTE_PORT: localPort,
      ...Object.fromEntries(
        passed.flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : [])),
      ),
    },
  ),
  // The server closes the tunnel when these lines stop, which frees the port
  // for the next connection after the Mac sleeps.
  // macOS keeps /bin/sh out of Documents, so the tunnel does not start there.
  agent("tunnel", state, [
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
    `127.0.0.1:${port}:127.0.0.1:${localPort}`,
    server,
  ]),
];

// A release checks that this version of the services is set up.
recordServices(state, fileURLToPath(import.meta.url));

const watchdog = `exec bash -c 'while read -r -t ${silence} _; do :; done; kill $PPID'`;
// permitopen has no "none" here, so it names a port nothing listens on.
const limits = `restrict,port-forwarding,permitlisten="127.0.0.1:${port}",permitopen="127.0.0.1:1",command="${watchdog}"`;
console.log(`Prepared, not started:
${[key, ...paths].map((p) => "  " + p).join("\n")}

1. Add this line to ~/.ssh/authorized_keys on ${server}:

${limits} ${readFileSync(key + ".pub", "utf8").trim()}

2. Stop any Ducky you started by hand, then run:

npm run release
launchctl bootstrap gui/$(id -u) '${paths[1]}'

To turn remote access off:

launchctl bootout gui/$(id -u)/local.ducky.tunnel
launchctl bootout gui/$(id -u)/local.ducky.server`);
