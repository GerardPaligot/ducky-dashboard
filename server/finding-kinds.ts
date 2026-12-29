import { kindRules } from "../shared/finding-kinds.ts";
import { correctsFor } from "../shared/improvements.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Run } from "../shared/schema/workflows.ts";

// Adds the rules about the kind and the proof of a finding to the prompt of a reviewer, just
// before it starts. The approved prompt has no room for them, so no form shows them.
export const giveKinds = (
  prompt: string,
  {
    comments,
    profile,
    requestId,
  }: Pick<LaunchRequest, "comments" | "profile" | "requestId">,
  {
    inDucky,
    project,
    run,
  }: { inDucky: boolean; project?: DuckyProject; run?: Run },
) =>
  [
    prompt,
    kindRules({
      ...{ profile, requestId, repository: project?.repository },
      where: inDucky ? "ducky" : comments ? "pull" : "answer",
      corrects: correctsFor(run, requestId),
    }),
  ].join("\n");
