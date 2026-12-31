import { type LaunchRequest, type NextSteps } from "./schema/launch.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { type Provider } from "./schema/tools.ts";
import { toolName } from "./tool-names.ts";

// The uses that start with a skill of dstack.
const skills: Partial<Record<ProfileId, string>> = {
  auto: "auto",
  "perf-improver": "auto",
  architect: "architect",
  challenger: "interrogate",
};

// How each tool that has these skills starts one.
const marks = new Map<Provider, string>([
  ["claude", "/"],
  ["codex", "$"],
]);

type Opening =
  | { kind: "none" }
  | { kind: "skill"; text: string }
  // The use starts with a skill, and this tool does not have it. #208 gives the
  // instructions of Ducky here instead.
  | { kind: "missing" };

// How the first message of a use begins with this tool.
export function openingOf(profile: ProfileId, provider: Provider): Opening {
  const skill = skills[profile];
  if (!skill) return { kind: "none" };
  const mark = marks.get(provider);
  return mark
    ? { kind: "skill", text: `${mark}dstack:${skill}` }
    : { kind: "missing" };
}

// The name of that skill, without how the tool starts it.
export function skillOf(profile: ProfileId, provider: Provider) {
  const opening = openingOf(profile, provider);
  return opening.kind === "skill" ? opening.text.slice(1) : undefined;
}

type Start = Pick<LaunchRequest, "orchestrator" | "profile" | "provider">;

// Why this use cannot start with this tool.
export const lacksSkill = (
  profile: ProfileId,
  ref: Pick<Start, "orchestrator" | "provider">,
) =>
  openingOf(profile, ref.provider).kind === "missing"
    ? `This use starts with instructions that ${toolName(ref)} does not have. Choose another tool or another use.`
    : undefined;

// The same for its designer, and for the bots that continue its work. A step without a bot
// is a message to an agent that already works.
export function stepLacksSkill({
  designer,
  workflow: next,
}: {
  designer?: Start;
  workflow?: NextSteps;
}) {
  const { final } = next ?? {};
  const steps = [
    ...[...(next?.review ?? []), next?.fix, next?.conflicts],
    ...[next?.update?.fixer, final?.check, final?.findings, final?.ci],
  ].filter((step) => step?.bot);
  for (const step of [designer, ...steps]) {
    const reason = step && lacksSkill(step.profile, step);
    if (reason) return reason;
  }
}
