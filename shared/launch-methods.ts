import { designFirst } from "./designs.ts";
import { asBefore } from "./project-first.ts";
import { performanceMethod } from "./performance.ts";
import { commentRule } from "./outside.ts";
import { type LaunchRequest } from "./schema/launch.ts";
import { canPost, profileOf } from "./schema/profiles.ts";
import { type GlobalRequest } from "./schema/runs.ts";
import { openingOf } from "./skills.ts";
import { buildSteps } from "./methods/build.ts";
import { challengeSteps } from "./methods/challenge.ts";
import { designSteps } from "./methods/design.ts";
import { skillIn, useOf } from "./harness.ts";
import { codeOf } from "../services/index.ts";

type Code = ReturnType<typeof codeOf>;

export function profilePrompt(
  {
    profile,
    provider,
    comments,
  }: GlobalRequest & Pick<LaunchRequest, "comments">,
  sourceId: string,
  description: string = profileOf(profile).description,
  // Ducky takes the findings, so the others need not read them in the answer.
  inDucky = false,
) {
  const opening = openingOf(profile, provider, sourceId);
  const first = [
    opening.kind === "skill" && opening.text,
    description,
    canPost(profile) && !comments && !inDucky && "Report findings locally.",
  ]
    .filter(Boolean)
    .join(" ");
  // The method for performance begins with its sentence.
  return opening.kind === "skill" &&
    opening.note &&
    useOf(profile) !== "performance"
    ? `${first}\n${opening.note}`
    : first;
}

// How to work in this use. Without a skill of the owner, Ducky says it.
export function methodOf(
  {
    design,
    lessons,
    profile,
    provider,
    repair,
  }: Pick<LaunchRequest, "profile" | "provider"> &
    Partial<Pick<LaunchRequest, "design" | "lessons" | "repair">>,
  sourceId: string,
  code?: Code,
) {
  const opening = openingOf(profile, provider, sourceId);
  if (opening.kind === "skill")
    return performanceMethod(profile, code, opening.note);
  switch (useOf(profile)) {
    case "build":
      // These two have steps of their own.
      return !repair && !lessons && buildSteps(design?.kind === "follow");
    case "design":
      return designSteps;
    case "challenge":
      return challengeSteps;
    default:
      return performanceMethod(profile, code);
  }
}

// The prompt of a builder as it was when a design took the place of the skill, and before the
// rule about comments. A start that was approved then still has it. It takes what `asBefore`
// gives, so the line about the skill has its older words too.
export function withoutSkill(prompt: string) {
  const skill = skillIn(prompt);
  if (!skill) return prompt;
  return [true, false].reduce(
    (text, none) => text.replace(asBefore(designFirst(none, skill)) + "\n", ""),
    // After its mark and before its space.
    prompt.slice(skill.length + 2).replace("\n" + commentRule, ""),
  );
}
