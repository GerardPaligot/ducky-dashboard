import { codeOf } from "../../services/index.ts";
import { repositoryOf } from "../../shared/links.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Draft } from "../components/AgentActions.tsx";
import { type Entry } from "../../shared/state/work.ts";

// What the form of a new agent says at first.
export function initialInstructions(entry?: Entry) {
  if (entry?.kind === "PR") {
    const { url, headRefOid } = entry.value;
    return `Review ${url}${headRefOid ? " at " + headRefOid : ""} using ${codeOf(repositoryOf(url)).command}.`;
  }
  return "";
}

export const designerOf = (
  { design }: NonNullable<Draft["challenge"]>,
  data: Snapshot,
) =>
  data.bots?.find((b) => b.id === design.designer.botId)?.name ??
  "The designer";
