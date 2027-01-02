import { whatIsLeft } from "../before/left.ts";
import { guard } from "./sources/guard.ts";
import { createLimits } from "./sources/limits.ts";
import { mkdirSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname } from "node:path";
import { z } from "zod";
import { doorsOf, inUse, openDoors } from "../command/doors.ts";
import { isPublicOrigin, wrongOrigin } from "../shared/public-origin.ts";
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
import { openDashboard, runDashboard } from "./dashboard-service.ts";
import { openTunnel } from "./tunnel-service.ts";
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
const publicOrigin = process.env.DUCKY_PUBLIC_ORIGIN || undefined;
if (publicOrigin && !isPublicOrigin(publicOrigin)) {
  process.stderr.write(wrongOrigin + "\n");
  process.exit(1);
}
const address = `http://127.0.0.1:${port}`;
const doors = doorsOf(dbPath);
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
    ...{ address, computers, dbPath, socket: doors.command },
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
const ducky = createDucky(services, { publicOrigin, address: () => address });
try {
  await openDoors(doors, ducky);
} catch (error) {
  process.stderr.write(
    (error instanceof Error && error.message === inUse
      ? inUse
      : "Ducky could not open its sockets beside its database.") + "\n",
  );
  process.exit(1);
}
ducky.watch();
// The launcher is the same file for the agents that started before, so they get the socket too.
// Nobody waits for it, and it never rejects.
void (services.updates
  ? services.command.install()
  : services.command.at().catch(() => {}));
openDashboard({
  isInstalled: !!services.updates,
  note: failures.note,
  run: () => runDashboard({ socket: doors.dashboard, note: failures.note }),
});
openTunnel({ isInstalled: !!services.updates, note: failures.note });
if (services.updates)
  try {
    const left = whatIsLeft({ dbPath, door: doors.command });
    failures.note("From before the dashboard: " + left);
  } catch {
    // Only the owner reads it, to know when that code can go.
  }
