import { codeName } from "../services/index.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { refuse } from "./route.ts";
import { type Services } from "./services.ts";
import { clock, help } from "./sources/problems.ts";

export const toolSilent = (id: OrchestratorId) =>
  `${orchestratorNames[id]} did not answer. ${help(orchestratorNames[id])}`;

// Why something that needs a service does not go on now. With its limit, it goes on by
// itself. Without a service, it is about the code of any repository.
export function unanswered(
  { limits }: Pick<Services, "limits">,
  service?: { folder: string; name: string },
) {
  const { name = codeName() } = service ?? {};
  const limit = limits.held(service);
  return limit
    ? `Ducky waits for ${name}, because its limit is reached${limit.until ? " until " + clock(limit.until) : ""}. It goes on by itself.`
    : `Ducky cannot check ${name}.`;
}

export const unreadOrigin = `Git could not read the ${codeName()} address of this project.`;

export const notInDucky = "Add this project to Ducky first.";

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
      catalog.reasons[id] +
        (catalog.absent.includes(id)
          ? " It may be updating. If you removed it, take it out of DUCKY_ORCHESTRATORS and restart Ducky."
          : ""),
    ]),
  );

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
  (catalog.absent.includes(tool)
    ? silence([tool], catalog)
    : orchestratorNames[tool] + " does not know this project.");

// A tool that does not answer may hide what is missing.
export const notListed = (catalog: Catalog, error: string, status = 404) =>
  catalog.errors.length
    ? refuse(502, uncheckedTools(catalog))
    : refuse(status, error);

export const agentGone = "This agent is no longer available.";

export const unconfirmed = (tool = "the agent tool") =>
  `No confirmation from ${tool}. Check the agent before retrying.`;
