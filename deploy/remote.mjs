// Prepares the access from other devices: the files of the gateway in a folder of the owner,
// then the services of this Mac. It never contacts the server. `gateway` writes only the files.
import { existsSync, mkdirSync } from "node:fs";
import { isIP, isIPv4 } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { dbPath, expandHome } from "../server/config.ts";
import { recordServices } from "../server/storage/release.ts";
import { openSettings, settingsFile } from "../server/storage/settings.ts";
import { checkFolder, writeGateway } from "./gateway.mjs";
import { domain } from "./launchd.mjs";
import {
  dashboardIn,
  files,
  key,
  labels,
  live,
  readService,
  serverEnv,
  writeDashboard,
  writeServer,
  writeTunnel,
} from "./services.mjs";

const usage =
  "Usage: npm run remote:setup -- [gateway] [https://ducky.example.com] [user@server] [--folder <folder> --listen <address:port> --allow <address>]";

function stop(lines) {
  console.error(lines.join("\n"));
  process.exit(1);
}

function read() {
  try {
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      options: {
        folder: { type: "string" },
        listen: { type: "string" },
        allow: { type: "string", multiple: true },
      },
    });
    const only = positionals[0] === "gateway";
    const [origin, server, ...more] = positionals.slice(only ? 1 : 0);
    if (more.length) throw Error("Too many values.");
    return { only, origin, server, ...values };
  } catch (error) {
    stop([error.message, usage]);
  }
}

const isOrigin = (text) =>
  URL.canParse(text) &&
  text.startsWith("https://") &&
  new URL(text).origin === text;
const isServer = (text) => /^[\w.-]+@[\w.-]+$/.test(text);

function isListen(text) {
  const [address, port, ...more] = text.split(":");
  return (
    !more.length &&
    isIPv4(address) &&
    /^[1-9]\d{0,4}$/.test(port ?? "") &&
    Number(port) <= 65535
  );
}

if (process.platform === "linux")
  stop([
    "The access from other devices works only on macOS for now. Nothing changed.",
  ]);
const given = read();
const { only } = given;
// The versions of Ducky compare this file with their own.
const services = fileURLToPath(new URL("mac-services.mjs", import.meta.url));
// What the services of today say, for a setup from before the settings had it.
const service = readService("server");
const running = service?.env ?? {};
const settings = openSettings(settingsFile(dbPath));
let known;
try {
  known = settings.read().remote;
} catch (error) {
  stop([error.message]);
}
const origin = given.origin ?? known?.origin ?? running.DUCKY_PUBLIC_ORIGIN;
const server =
  given.server ?? known?.server ?? readService("tunnel")?.args.at(-1);
const folder = given.folder ?? known?.gateway?.folder;
const listen = given.listen ?? known?.gateway?.listen;
const allow = given.allow ?? known?.gateway?.allow;
const wantsGateway =
  only || [folder, listen, allow].some((value) => value !== undefined);

const problems = [];
// Without `valid`, any text is good.
function check(name, value, form, valid) {
  if (!value?.length) problems.push(`${name} is missing. Give ${form}.`);
  else if (!valid(value)) problems.push(`${name} is wrong. Give ${form}.`);
}
check("The address", origin, "https://ducky.example.com", isOrigin);
if (!only || server) check("The server", server, "user@server", isServer);
const path = folder && resolve(expandHome(folder));
if (wantsGateway) {
  check("--folder", path, "a folder outside every copy of Ducky", (at) =>
    // A link in the folder can lead back into a copy.
    [at, join(at, "deploy/gateway")].every(checkFolder),
  );
  check("--listen", listen, "an IPv4 address and a port", isListen);
  check("--allow", allow, "the address of each caller", (all) =>
    all.every((ip) => isIP(ip)),
  );
}
if (!only && !service)
  problems.push("Run npm run setup first. It installs Ducky on this Mac.");
if (problems.length) stop([...problems, "Nothing was written.", usage]);

if (wantsGateway) writeGateway(path, { origin, listen, allow });
else
  console.log(
    "No gateway files. Give --folder, --listen and --allow to write them.",
  );
if (server) {
  mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  settings.change((now) => ({
    ...now,
    remote: {
      ...now.remote,
      ...{ origin, server },
      ...(wantsGateway && {
        gateway: { ...now.remote?.gateway, folder: path, listen, allow },
      }),
    },
  }));
} else
  console.log(
    "The values were not saved, because the server is not known. Give user@server to save them.",
  );
if (!only) {
  const localPort =
    process.env.DUCKY_REMOTE_PORT || running.DUCKY_REMOTE_PORT || "4180";
  const env = serverEnv(running, {
    ...process.env,
    DUCKY_PUBLIC_ORIGIN: origin,
    DUCKY_REMOTE_PORT: localPort,
  });
  await writeServer(env);
  // Without one, the version is from before it, and its server has both ports.
  if (existsSync(dashboardIn(join(live, "current")))) await writeDashboard(env);
  const line = await writeTunnel(server, localPort);
  recordServices(live, services);
  console.log(`Prepared, not started:
${[key, ...Object.values(files())]
  .filter((path) => existsSync(path))
  .map((path) => "  " + path)
  .join("\n")}

1. Add this line to ~/.ssh/authorized_keys on ${server}:

${line}

2. Then restart Ducky with the access:

npm run setup

To turn the access from other devices off:

launchctl bootout ${domain}/${labels.tunnel}
rm '${files().tunnel}'`);
}
