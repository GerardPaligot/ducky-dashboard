import { orchestratorNames } from "../../shared/schema.ts";

export const sources = {
  ...orchestratorNames,
  asana: "Asana",
  githubTasks: "GitHub Issues",
  github: "GitHub",
  vitals: "Play Console",
} as const;

export const reviewLabel = {
  approved: "Approved",
  changes: "Changes requested",
  requested: "Requested",
  pending: "Pending",
  unknown: "No review",
};
