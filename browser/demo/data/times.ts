import { type ProfileId } from "../../../shared/schema/profiles.ts";
import {
  type StepTimes,
  type UsualTime,
} from "../../../shared/schema/step-times.ts";
import { ago } from "./basics.ts";
import { project, stepOf } from "./roadmaps.ts";

const minutes = (from: number, to: number): UsualTime => ({
  ...{ from: from * 60_000, to: to * 60_000 },
});

// The other projects have fewer than 20 steps of the same work.
export const usualTimes: Record<
  string,
  Partial<Record<ProfileId, UsualTime>> | undefined
> = {
  [project.id]: {
    auto: minutes(20, 60),
    reviewer: minutes(5, 25),
    "final-checker": minutes(1, 4),
  },
};

const wait = (
  key: string,
  what: StepTimes["waits"][number]["for"],
  since: number,
) => ({ runId: stepOf(key).launchId, for: what, since: ago(since) });

// Since when the workflows of the plan wait.
export const waits: StepTimes["waits"] = [
  wait("timeline", "task", 18),
  wait("space", "you", 10),
  wait("soil", "ci", 6),
  wait("shed", "place", 17),
];
