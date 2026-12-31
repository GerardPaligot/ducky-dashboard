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
import { skillOf } from "../shared/skills.ts";
import { toolName } from "../shared/tool-names.ts";
import { type Services } from "./services.ts";
import { usualAccount } from "./tools.ts";

// What a start on another computer needs, that nobody has to check for this Mac.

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

// Why an agent there would miss a skill that its first message or its project needs.
export async function lacksSkills(
  services: Pick<Services, "computers" | "tools">,
  request: Pick<
    LaunchRequest,
    "account" | "computer" | "orchestrator" | "profile" | "provider"
  >,
  // The one there, for the account of the request.
  account: string,
  {
    root,
    sourceId,
    tasks,
  }: Pick<DuckyProject, "sourceId"> &
    Partial<Pick<DuckyProject, "tasks">> & { root: string },
  // A planned start tries again.
  planned = false,
) {
  const { computer, orchestrator, profile, provider } = request;
  if (!computer || !services.tools) return;
  const way = tasks && wayOf(tasksIn(tasks).folder);
  const skills = [
    skillOf(profile, provider),
    way?.kind === "launcher" ? way.skill : undefined,
  ].filter((name) => name !== undefined);
  try {
    const reason = await services.tools.lacking(
      { orchestrator, provider, account },
      {
        ...{ computer, profile, root, skills, sourceId },
        account: request.account ?? usualAccount,
      },
    );
    return reason
      ? { status: planned ? 502 : 409, body: { error: reason } }
      : undefined;
  } catch {
    // Says nothing about the skills, so a plan does not keep it as a problem of its step.
    return {
      status: 502,
      body: {
        error: `Ducky could not check the skills of ${toolName(request)} on ${nameIn(services, computer)}.`,
      },
    };
  }
}
