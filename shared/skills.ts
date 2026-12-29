import { type ProfileId } from "./schema/profiles.ts";

// The uses that start with a skill of dstack.
export const skills: Partial<Record<ProfileId, string>> = {
  auto: "auto",
  "perf-improver": "auto",
  architect: "architect",
  challenger: "interrogate",
};
