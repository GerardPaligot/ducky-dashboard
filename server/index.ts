import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { orchestratorId } from "../shared/schema.ts";
import { dbPath, repository } from "./config.ts";
import { createDucky } from "./server.ts";
import { createPaseo } from "./orchestrators/paseo.ts";
import { createOrca } from "./orchestrators/orca.ts";
import { sendPush } from "./push.ts";
import { readMain } from "./sources/main.ts";
import { run } from "./sources/run.ts";
import { openUpdates } from "./updates.ts";
import {
  readTaskDetail,
  readOpenPR,
  readBranchPRs,
  readPRState,
  readMerge,
  readPublished,
  readBranch,
  readCommenter,
  readTaskPRs,
  checkIssues,
  getAsanaProject,
  readProjectSources,
  forgetTasks,
  readSources,
  readTrace,
  searchAsanaProjects,
} from "./sources/index.ts";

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
    (process.env.DUCKY_ORCHESTRATORS || "paseo,orca")
      .split(",")
      .map((name) => name.trim()),
  );
if (!chosen.success) {
  process.stderr.write(
    "DUCKY_ORCHESTRATORS accepts paseo and orca, separated by commas.\n",
  );
  process.exit(1);
}
const create = { paseo: createPaseo, orca: createOrca };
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
const services = {
  readTaskDetail,
  readOpenPR,
  readBranchPRs,
  readPRState,
  readMerge,
  readPublished,
  readBranch,
  readCommenter,
  sendPush,
  readTaskPRs,
  dbPath,
  orchestrators: [...new Set(chosen.data)].map((id) => create[id]()),
  readSources,
  readTrace,
  checkIssues,
  getAsanaProject,
  searchAsanaProjects,
  readProjectSources,
  forgetTasks,
  updates: openUpdates({ readMain: () => readMain(run), dbPath, publicOrigin }),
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
