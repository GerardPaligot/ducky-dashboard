import { type Snapshot } from "../shared/schema/snapshot.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { refuse } from "./route.ts";
import { help } from "./sources/problems.ts";

export const toolSilent = (id: OrchestratorId) =>
  `${orchestratorNames[id]} did not answer. ${help(orchestratorNames[id])}`;

export const toolErrors = (catalog: Catalog): Snapshot["errors"] =>
  Object.fromEntries(catalog.errors.map((id) => [id, catalog.reasons[id]]));

// The tools that may hide what is true now, also when the page does not say it yet.
export const unsureTools = ({ errors, older }: Catalog): Snapshot["errors"] =>
  Object.fromEntries([...errors, ...older].map((id) => [id, "Not read now."]));

export const toolNames = (ids: OrchestratorId[]) =>
  ids.map((id) => orchestratorNames[id]).join(" and ");

// For a change that needs every tool.
export const uncheckedTools = ({ errors, reasons }: Catalog, where = "") =>
  [
    `Ducky could not check ${toolNames(errors)}${where}.`,
    ...errors.map((id) => reasons[id]),
  ].join(" ");

export const unknownProject = (tool: OrchestratorId, catalog: Catalog) =>
  catalog.reasons[tool] ??
  orchestratorNames[tool] + " does not know this project.";

// A tool that does not answer may hide what is missing.
export const notListed = (catalog: Catalog, error: string) =>
  catalog.errors.length
    ? refuse(502, toolErrors(catalog)[catalog.errors[0]]!)
    : refuse(404, error);

export const agentGone = "This agent is no longer available.";

export const unconfirmed = (tool = "the agent tool") =>
  `No confirmation from ${tool}. Check the agent before retrying.`;
