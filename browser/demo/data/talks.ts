import { type ShownTalk } from "../../../shared/schema/talks.ts";
import { ago } from "./basics.ts";
import { asked, runs, talked, talkId } from "./checks.ts";
import { talk } from "./in-review.ts";

// The conversations of the tasks with the Chief of Staff, the last one of each. Its two
// checks and what the owner asked for there are in `checks.ts`.
const { id: work, projectId, taskId } = runs[talked];

export const saved: Omit<ShownTalk, "state">[] = [
  {
    ...{ id: talkId, work, projectId, taskId },
    ...{ orchestrator: "orca", agentId: "demo-" + talkId, at: ago(190) },
    actions: [{ at: asked.at, do: "check", text: asked.text }],
  },
  talk,
];
