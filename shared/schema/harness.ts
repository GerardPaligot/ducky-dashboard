import { z } from "zod";
import { resourceId, text } from "./basics.ts";

// What a bot starts with: the instructions of Ducky, or a skill of a plugin that is installed.

// Letters, numbers, "-", "_" and ".", and never "..", because it becomes a part of a path.
const name = text
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)
  .refine((n) => !n.includes(".."));

// The plugin for the own conversations of the owner. No bot starts with it.
export const ownPlugin = "ducky";

export const isOwnPlugin = (plugin: string) =>
  plugin.trim().toLowerCase() === ownPlugin;

export const skillName = name;

export const pluginName = name.refine((n) => !isOwnPlugin(n));

// What a bot does, when it can start with a skill.
export const harnessUse = z.enum([
  "build",
  "design",
  "challenge",
  "performance",
]);

export type HarnessUse = z.infer<typeof harnessUse>;

const chosen = z.strictObject({
  skill: name,
  // One line that goes with the skill.
  note: text
    .trim()
    .min(1)
    .max(300)
    .regex(/^[^\x00-\x1f\x7f\u2028\u2029]*$/u)
    .optional(),
});

export type ChosenSkill = z.infer<typeof chosen>;

export const harness = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("ducky") }),
  z.strictObject({
    kind: z.literal("custom"),
    // Absent for a tool that has the instructions of Ducky.
    plugins: z
      .strictObject({
        claude: pluginName.optional(),
        codex: pluginName.optional(),
      })
      .refine((p) => p.claude ?? p.codex),
    // The same for a use.
    uses: z.strictObject({
      build: chosen.optional(),
      design: chosen.optional(),
      challenge: chosen.optional(),
      performance: chosen.optional(),
    }),
  }),
]);

export type Harness = z.infer<typeof harness>;

// `place` is the ID of a team or the `sourceId` of a project.
export const savedHarness = z.object({ place: resourceId, harness });

export type SavedHarness = z.infer<typeof savedHarness>;

export const harnessRequest = z.strictObject({
  place: resourceId,
  // `null` removes the one of this place, which then has the one of its team.
  harness: harness.nullable(),
  // The projects whose harness changes, as the page named them.
  named: z.array(resourceId).max(1000).optional(),
});

export type HarnessRequest = z.infer<typeof harnessRequest>;

const found = z.union([
  z.object({
    plugins: z.array(z.object({ name: text, skills: z.array(text) })),
  }),
  z.object({ problem: text }),
]);

export type FoundPlugins = z.infer<typeof found>;

// The plugins that are on for the usual account of this computer.
export const pluginList = z.object({ claude: found, codex: found });

export type PluginList = z.infer<typeof pluginList>;

// Why a skill cannot start. "unchecked" when Ducky cannot tell.
export const skillProblem = z.enum(["missing", "off", "noSkill", "unchecked"]);

export type SkillProblem = z.infer<typeof skillProblem>;

export const harnessCheck = z.union([
  z.object({ state: z.literal("ready") }),
  z.object({ state: skillProblem, reason: text, plugin: text, skill: text }),
]);

export type HarnessCheck = z.infer<typeof harnessCheck>;
