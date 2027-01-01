import { guard } from "./sources/guard.ts";
import { createLimits } from "./sources/limits.ts";
import { mkdirSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname } from "node:path";
import { z } from "zod";
import { toolOf } from "../services/index.ts";
import { orchestratorId } from "../shared/schema/tools.ts";
import { adapters } from "./adapters.ts";
import { createCannotShow } from "./cannot-show.ts";
import { openCommand } from "./command.ts";
import { dbPath } from "./config.ts";
import { diskOf } from "./computers/disk-there.ts";
import { diskHere } from "./computers/disk.ts";
import { gitOf } from "./computers/git.ts";
import { openComputers, openLink } from "./computers/index.ts";
import { openJoined } from "./computers/joined.ts";
import { realGit } from "./git.ts";
import { createDucky } from "./server.ts";
import { sendPush } from "./push.ts";
import { openRecords } from "./records.ts";
import { openRelay } from "./relay/index.ts";
import {
  ownRepository,
  readMain,
  repositoryUrl,
} from "../services/github/main.ts";
import { createFailureLog } from "./sources/problems.ts";
import { createCommands } from "./sources/commands.ts";
import { start } from "./sources/run.ts";
import { createVariables } from "./sources/variables.ts";
import { openUpdates } from "./updates.ts";
import { createSources } from "./sources/sources.ts";
import { openSettings, settingsFile } from "./storage/settings.ts";
import { isFromBefore, openWays } from "./ways.ts";

mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
// Before anything opens it, which makes it.
const fromBefore = isFromBefore(dbPath);
const chosen = z
  .array(orchestratorId)
  .min(1)
  .safeParse(
    (process.env.DUCKY_ORCHESTRATORS || orchestratorId.options.join())
      .split(",")
      .map((name) => name.trim()),
  );
if (!chosen.success) {
  process.stderr.write(
    `DUCKY_ORCHESTRATORS accepts ${orchestratorId.options.join(" and ")}, separated by commas.\n`,
  );
  process.exit(1);
}
const port = Number(process.env.DUCKY_PORT || 4179);
const remotePort = Number(process.env.DUCKY_REMOTE_PORT || 4180);
const publicOrigin = process.env.DUCKY_PUBLIC_ORIGIN || undefined;
if (
  publicOrigin &&
  (!publicOrigin.startsWith("https://") ||
    !URL.canParse(publicOrigin) ||
    new URL(publicOrigin).origin !== publicOrigin)
) {
  process.stderr.write(
    "DUCKY_PUBLIC_ORIGIN must look like https://ducky.example.com, without a path.\n",
  );
  process.exit(1);
}
const failures = createFailureLog();
const limits = createLimits();
const settings = openSettings(settingsFile(dbPath));
const relay = openRelay({ dbPath, note: failures.note });
const computers = openComputers(
  ...([settings, openLink(openJoined(relay).way), undefined] as const),
  failures.note,
);
const disk = diskOf(diskHere, computers.disk);
const git = gitOf(realGit, computers.git);
const ways = openWays(settings, fromBefore, (names) =>
  createVariables({
    ...names,
    env: process.env,
    shell: userInfo().shell,
    note: failures.note,
  }),
);
const tools = [...new Set(chosen.data)].map((id) => ({
  id,
  adapter: adapters.get(toolOf(id).folder)!,
}));
// A Mac has the Finder, and each tool shows its window there.
const isLinux = process.platform === "linux";
const read = guard(createCommands({ start, ...ways }), failures, limits);
const services = {
  ...createSources(read, failures, limits, settings),
  ...{ computers, disk, git, relay },
  ways: ways.shown,
  failures,
  shared: true,
  dbPath,
  home: homedir(),
  records: openRecords(
    ...([disk, undefined] as const),
    (computer) => computers.link(computer)?.there()?.home,
    failures.note,
  ),
  orchestrators: tools.map(({ adapter }) => adapter.agents!(computers)),
  sendPush,
  openFolder: isLinux
    ? undefined
    : (path: string) => read("open", ["-a", "Finder", path]),
  cannotShow: isLinux ? createCannotShow(tools) : undefined,
  command: openCommand({
    ...{ address: `http://127.0.0.1:${port}`, computers, dbPath },
    ...{ home: homedir(), note: failures.note },
  }),
  updates: openUpdates({
    readMain: (repository) => readMain(read, repository),
    own: ownRepository,
    urlOf: repositoryUrl,
    settings,
    limits,
    dbPath,
  }),
};
const { local, remote, watch } = createDucky(services, publicOrigin);
watch();
local.listen(port, "127.0.0.1", () =>
  process.stdout.write(`Ducky is running at http://127.0.0.1:${port}\n`),
);
// Nobody waits for it, and it never rejects.
if (services.updates) void services.command.install();
remote?.listen(remotePort, "127.0.0.1", () =>
  process.stdout.write(
    `Paired devices reach it at ${publicOrigin} through port ${remotePort}\n`,
  ),
);
