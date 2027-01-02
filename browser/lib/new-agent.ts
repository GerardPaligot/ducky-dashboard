import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Draft } from "../components/AgentActions.tsx";

export const designerOf = (
  { design }: NonNullable<Draft["challenge"]>,
  data: Snapshot,
) =>
  data.bots?.find((b) => b.id === design.designer.botId)?.name ??
  "The designer";
