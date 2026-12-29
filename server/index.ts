import { guard } from "./sources/guard.ts";
import { createLimits } from "./sources/limits.ts";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { toolOf } from "../services/index.ts";
import { orchestratorId } from "../shared/schema/tools.ts";
import { adapters } from "./adapters.ts";
import { dbPath, repository } from "./config.ts";
import { realGit as git } from "./git.ts";
import { createDucky } from "./server.ts";
import { sendPush } from "./push.ts";
import { openRecords } from "./records.ts";
import {
  ownRepository,
  readMain,
  repositoryUrl,
} from "../services/github/main.ts";
import { createFailureLog } from "./sources/problems.ts";
import { run } from "./sources/run.ts";
import { openUpdates } from "./updates.ts";
import { createSources } from "./sources/index.ts";
import { openSettings, settingsFile } from "./storage/settings.ts";

if (!process.env.DUCKY_REPOSITORY || !existsSync(join(repository, ".git"))) {
  process.stderr.write(
    "Copy .env.example to .env and set DUCKY_REPOSITORY to the Git checkout Ducky should follow.\n",
  );
  process.exit(1);
}
mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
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
const read = guard(run, failures, limits);
const settings = openSettings(settingsFile(dbPath));
const services = {
  ...createSources(read, git, failures, limits, settings),
  git,
  failures,
  shared: true,
  dbPath,
  home: homedir(),
  records: openRecords(),
  orchestrators: [...new Set(chosen.data)].map((id) =>
    adapters.get(toolOf(id).folder)!.agents!(),
  ),
  sendPush,
  openFolder: (path: string) => read("open", ["-a", "Finder", path]),
  updates: openUpdates({
    readMain: (repository) => readMain(read, repository),
    own: ownRepository,
    urlOf: repositoryUrl,
    settings,
    limits,
    dbPath,
    publicOrigin,
  }),
};
const { local, remote, watch } = createDucky(services, publicOrigin);
watch();
local.listen(port, "127.0.0.1", () =>
  process.stdout.write(`Ducky is running at http://127.0.0.1:${port}\n`),
);
remote?.listen(remotePort, "127.0.0.1", () =>
  process.stdout.write(
    `Paired devices reach it at ${publicOrigin} through port ${remotePort}\n`,
  ),
);
