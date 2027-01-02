import { nameBlanks } from "../shared/branches.ts";
import { endBlanks } from "../shared/completions.ts";
import { withKeys } from "./keys.fixture.ts";

// What the owner could read of a prompt, without what only its agent got.
export const unfilled = (prompt: string) =>
  withKeys(prompt)
    .replace(
      /(ask \/api\/branch .*?)Authorization: Bearer [\w-]{43}"/g,
      (_, call: string) => `${call}${nameBlanks.key}"`,
    )
    .replace(/Authorization: Bearer [\w-]{43}"/g, `${endBlanks.key}"`);

// The part of a prompt that the owner approved, without its report and its kinds.
export const approvedPart = (prompt: string) =>
  unfilled(prompt).split(
    /\n\nYour report to Ducky:|\nRules for each finding\./,
  )[0];
