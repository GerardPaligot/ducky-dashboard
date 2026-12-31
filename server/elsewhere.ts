import { wayOf } from "../services/ways.ts";
import { tasksIn } from "../services/index.ts";
import { type ComputerId } from "../shared/places.ts";
import { toolsOn } from "../shared/schema/computers.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import { skillIn } from "../shared/harness.ts";
import { toolName } from "../shared/tool-names.ts";
import { type Services } from "./services.ts";
import { usualAccount } from "./tools.ts";

// What a start needs where it runs.

export const nameIn = (
  { computers }: Pick<Services, "computers">,
  computer: ComputerId | undefined,
) =>
  computer ? (computers?.nameOf(computer) ?? "another computer") : "this Mac";

// Ducky never takes the other agent tool by itself.
export function notSetUp(
  services: Pick<Services, "computers">,
  tool: OrchestratorId,
  computer: ComputerId | undefined,
) {
  if (!computer) return;
  // One that is off has it too, and its work waits.
  const saved = services.computers?.saved().find((c) => c.id === computer);
  return saved && toolsOn(saved).includes(tool)
    ? undefined
    : `${orchestratorNames[tool]} is not set up on ${nameIn(services, computer)}.`;
}

// Why an agent would miss the skill that its first message starts, or on another computer the
// one of its task service.
export async function lacksSkills(
  services: Pick<Services, "computers" | "tools">,
  request: Pick<
    LaunchRequest,
    "account" | "computer" | "orchestrator" | "profile" | "provider"
  > & { prompt: string },
  // The one there, for the account of the request.
  account: string,
  {
    root,
    sourceId,
    tasks,
  }: Pick<DuckyProject, "sourceId"> &
    Partial<Pick<DuckyProject, "tasks">> & { root: string },
  // A planned start tries again. What starts as it was approved keeps its harness.
  { kept, planned }: { kept?: boolean; planned?: boolean } = {},
) {
  const { computer, orchestrator, profile, prompt, provider } = request;
  if (!services.tools) return;
  // The owner sees the one of this Mac.
  const way = computer && tasks ? wayOf(tasksIn(tasks).folder) : undefined;
  const skills = way?.kind === "launcher" ? [way.skill] : [];
  try {
    const lacks = await services.tools.lacking(
      { orchestrator, provider, account },
      {
        ...{ computer, kept, profile, root, skills, sourceId },
        skill: skillIn(prompt),
        account: request.account ?? usualAccount,
      },
    );
    return lacks
      ? { status: planned ? 502 : 409, body: { error: lacks.reason } }
      : undefined;
  } catch {
    // Says nothing about the skills, so a plan does not keep it as a problem of its step.
    return {
      status: 502,
      body: {
        error: `Ducky could not check the skills of ${toolName(request)} on ${nameIn(services, computer)}. Try again.`,
      },
    };
  }
}
