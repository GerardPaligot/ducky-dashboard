import { existsSync } from "node:fs";
import {
  orchestratorNames,
  type OrchestratorId,
  type Snapshot,
} from "../shared/schema.ts";
import { repository } from "./config.ts";
import { type Catalog } from "./orchestrators/index.ts";

const checks: Record<OrchestratorId, string> = {
  paseo: "Check the local Paseo daemon and CLI.",
  orca: "Check the local Orca app and CLI.",
};

const check = (id: OrchestratorId) =>
  existsSync(repository)
    ? checks[id]
    : "The folder in DUCKY_REPOSITORY is missing. Restore it, or change the setting and restart Ducky.";

export const toolErrors = (catalog: Catalog): Snapshot["errors"] =>
  Object.fromEntries(catalog.errors.map((id) => [id, check(id)]));

export const toolNames = (ids: OrchestratorId[]) =>
  ids.map((id) => orchestratorNames[id]).join(" and ");

export const unknownProject = (tool: OrchestratorId, catalog: Catalog) =>
  catalog.errors.includes(tool)
    ? check(tool)
    : orchestratorNames[tool] + " does not know this project.";
