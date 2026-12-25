import { type PR } from "../../shared/schema/pulls.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";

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

// Empty when every comment is resolved.
export const unresolvedLabel = ({ unresolved }: PR) =>
  unresolved === undefined
    ? "Comments not read"
    : unresolved > 0
      ? `${unresolved} unresolved comment${unresolved > 1 ? "s" : ""}`
      : "";
