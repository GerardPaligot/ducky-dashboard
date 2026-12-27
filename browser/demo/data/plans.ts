import { launchPrompt } from "../../../shared/launch.ts";
import { type LaunchRequest } from "../../../shared/schema/launch.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { ago } from "./basics.ts";
import { bots } from "./bots.ts";
import { nameOf } from "./launches.ts";
import { projects } from "./projects.ts";
import { prs } from "./pulls.ts";
import { shortcuts, tasks } from "./tasks.ts";

const [implementer] = bots;

const request: LaunchRequest = {
  requestId: crypto.randomUUID(),
  projectId: "browser",
  taskId: shortcuts[0].id,
  bot: { id: implementer.id, instructions: implementer.instructions },
  profile: "auto",
  orchestrator: "paseo",
  provider: "codex",
  account: "codex",
  model: "demo-codex",
  reasoning: "high",
  includeRelated: false,
  instructions: "Reuse the shortcut dialog of the downloads screen.",
};

export const plans: Snapshot["plans"] = {
  paused: false,
  list: [
    {
      id: request.requestId,
      title: shortcuts[0].title,
      awaited: nameOf("demo-4"),
      condition: { type: "agent", id: "demo-4" },
      request: {
        ...request,
        prompt: launchPrompt(request, {
          agents: [],
          errors: {},
          issues: [],
          projects,
          prs,
          tasks,
        }),
      },
      createdAt: ago(75),
      state: { kind: "waiting" },
    },
  ],
};
