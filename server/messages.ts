import { existsSync } from "node:fs";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import { repository } from "./config.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { refuse } from "./route.ts";

const checks: Record<OrchestratorId, string> = {
  paseo: "Check the local Paseo daemon and CLI.",
  orca: "Check the local Orca app and CLI.",
};

const check = (id: OrchestratorId) =>
  existsSync(repository)
    ? checks[id]
    : "The folder in DUCKY_REPOSITORY is missing. Restore it, or change the setting and restart Ducky.";

export const unreadOrigin =
  "Git could not read the GitHub address of this project.";

// Says which of these tools did not answer, or were not found.
export function silence(ids: OrchestratorId[], { absent }: Catalog) {
  const lost = ids.filter((id) => absent.includes(id));
  const silent = ids.filter((id) => !absent.includes(id));
  return [
    ...(silent.length ? [`${toolNames(silent)} did not answer.`] : []),
    ...(lost.length
      ? [`${toolNames(lost)} ${lost.length > 1 ? "were" : "was"} not found.`]
      : []),
  ].join(" ");
}

export const toolErrors = (catalog: Catalog): Snapshot["errors"] =>
  Object.fromEntries(
    catalog.errors.map((id) => [
      id,
      catalog.absent.includes(id)
        ? silence([id], catalog) +
          " It may be updating. If you removed it, take it out of DUCKY_ORCHESTRATORS and restart Ducky."
        : check(id),
    ]),
  );

export const toolNames = (ids: OrchestratorId[]) =>
  ids.map((id) => orchestratorNames[id]).join(" and ");

export const unknownProject = (tool: OrchestratorId, catalog: Catalog) =>
  catalog.errors.includes(tool) || catalog.absent.includes(tool)
    ? silence([tool], catalog)
    : orchestratorNames[tool] + " does not know this project.";

// A tool that does not answer may hide what is missing.
export const notListed = (catalog: Catalog, error: string, status = 404) =>
  catalog.errors.length
    ? refuse(502, silence(catalog.errors, catalog) + " Try again.")
    : refuse(status, error);

export const agentGone = "This agent is no longer available.";

export const unconfirmed = (tool = "the agent tool") =>
  `No confirmation from ${tool}. Check the agent before retrying.`;
