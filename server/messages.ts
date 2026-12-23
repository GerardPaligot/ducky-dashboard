import {
  orchestratorNames,
  type OrchestratorId,
  type Snapshot,
} from "../shared/schema.ts";
import { type Catalog } from "./orchestrators/index.ts";

const checks: Record<OrchestratorId, string> = {
  paseo: "Check the local Paseo daemon and CLI.",
  orca: "Check the local Orca app and CLI.",
};

export const toolErrors = (catalog: Catalog): Snapshot["errors"] =>
  Object.fromEntries(catalog.errors.map((id) => [id, checks[id]]));

export const toolNames = (ids: OrchestratorId[]) =>
  ids.map((id) => orchestratorNames[id]).join(" and ");

export const unknownProject = (tool: OrchestratorId, catalog: Catalog) =>
  catalog.errors.includes(tool)
    ? checks[tool]
    : orchestratorNames[tool] + " does not know this project.";
