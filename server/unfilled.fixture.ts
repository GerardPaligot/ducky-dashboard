import { nameBlanks } from "../shared/branches.ts";
import { endBlanks } from "../shared/completions.ts";
import { withKeys } from "./keys.fixture.ts";

// What the owner could read of a prompt, without what only its agent got.
export const unfilled = (prompt: string) =>
  withKeys(prompt)
    .replace(
      /Bearer [\w-]{43}"(?=.*\/api\/branch )/g,
      `Bearer ${nameBlanks.key}"`,
    )
    .replace(/Bearer [\w-]{43}"/g, `Bearer ${endBlanks.key}"`)
    .replace(/http:\/\/127\.0\.0\.1:\d+/g, endBlanks.address);

// The part of a prompt that the owner approved, without its report and its kinds.
export const approvedPart = (prompt: string) =>
  unfilled(prompt).split(
    /\n\nYour report to Ducky:|\nRules for each finding\./,
  )[0];
