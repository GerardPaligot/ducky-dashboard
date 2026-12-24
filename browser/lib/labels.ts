import { orchestratorNames } from "../../shared/schema.ts";

export const sources = {
  ...orchestratorNames,
  asana: "Asana",
  githubTasks: "GitHub Issues",
  github: "GitHub",
  githubAccount: "GitHub account",
  vitals: "Play Console",
  backup: "Database backup",
} as const;

export const reviewLabel = {
  approved: "Approved",
  changes: "Changes requested",
  requested: "Requested",
  pending: "Pending",
  unknown: "No review",
};
