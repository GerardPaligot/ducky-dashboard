import { kindRules } from "../shared/finding-kinds.ts";
import { correctsFor } from "../shared/improvements.ts";
import { partRules, partsAsked } from "../shared/parts.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Run } from "../shared/schema/workflows.ts";

// Adds the rules about the kind, the proof and the part of a finding to the prompt of a
// reviewer, just before it starts. The approved prompt has no room for them, so no form
// shows them.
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
) => {
  const where = inDucky ? "ducky" : comments ? "pull" : "answer";
  const parts = partsAsked(prompt, run, requestId);
  return [
    prompt,
    kindRules({
      ...{ profile, requestId, repository: project?.repository, where },
      corrects: correctsFor(run, requestId),
    }),
    ...(parts.length ? [partRules(parts, where)] : []),
  ].join("\n");
};
