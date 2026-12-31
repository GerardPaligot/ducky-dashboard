import { type Assignment } from "../shared/schema/launch.ts";
import { type ProfileId, profileOf } from "../shared/schema/profiles.ts";
import { type Stores } from "./storage/index.ts";

// The looks at a whole project, which work in its reading folder.
export const isLook = ({ profile }: Pick<Assignment, "profile">) =>
  !!profileOf(profile).looks;

type Known = Pick<Stores, "compass" | "garden" | "lessons">;

// Where each one keeps its record, which has the ID of its launch.
const records: Partial<
  Record<
    ProfileId,
    (stores: Known, id: string) => { state: { kind: string } } | undefined
  >
> = {
  "lesson-finder": ({ lessons }, id) => lessons.get(id),
  "cleanup-finder": ({ garden }, id) => garden.looks.get(id),
  "compass-finder": ({ compass }, id) => compass.proposals.get(id),
};

// Whether its answer can still come.
export const isLooking = (
  stores: Known,
  { profile, requestId }: Pick<Assignment, "profile" | "requestId">,
) =>
  ["waiting", "working"].includes(
    records[profile]?.(stores, requestId)?.state.kind ?? "",
  );
