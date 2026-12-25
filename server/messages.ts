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

export const toolSilent = (id: OrchestratorId) =>
  `${orchestratorNames[id]} did not answer. ${check(id)}`;

export const toolErrors = (catalog: Catalog): Snapshot["errors"] =>
  Object.fromEntries(catalog.errors.map((id) => [id, check(id)]));

export const toolNames = (ids: OrchestratorId[]) =>
  ids.map((id) => orchestratorNames[id]).join(" and ");

export const unknownProject = (tool: OrchestratorId, catalog: Catalog) =>
  catalog.errors.includes(tool)
    ? check(tool)
    : orchestratorNames[tool] + " does not know this project.";

// A tool that does not answer may hide what is missing.
export const notListed = (catalog: Catalog, error: string) =>
  catalog.errors.length
    ? refuse(502, toolErrors(catalog)[catalog.errors[0]]!)
    : refuse(404, error);

export const agentGone = "This agent is no longer available.";

export const unconfirmed = (tool = "the agent tool") =>
  `No confirmation from ${tool}. Check the agent before retrying.`;
