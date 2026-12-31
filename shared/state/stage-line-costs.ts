import { type Said } from "./stage-line.ts";
import { type Subject } from "./stage-subject.ts";

export function costsLine(subject: Subject): Said {
  const { agents, missing, project, prs, run, task } = subject;
  if (!project || !task) return;
  const started =
    agents.length || missing.length || prs.length || run || task.completed;
  return {
    result: started
      ? "What it used, and what came back"
      : "No agent to count yet",
  };
}
