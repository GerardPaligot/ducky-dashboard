import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { bot, botRequest } from "./bots.ts";
import { instructionLimit, instructions } from "./launch.ts";
import { limitRequest, limits } from "./limits.ts";
import { shownWorkflows, workflowRequest } from "./workflows.ts";

// Where My team is kept, among the checkouts. A checkout has a path, so none has this ID.
export const teamId = "my-team";

const id = z.uuid();

const more = instructions.max(instructionLimit.project);

// One bot of My team in a project that follows.
export const teamLink = z.object({
  // The bot of My team.
  from: id,
  // The bot of the project. It keeps this ID also while it is left out, so it comes back
  // with its history.
  id,
  // Absent while it follows. "own" is a version of the project, and "left" is not there.
  as: z.enum(["own", "left"]).optional(),
  // What this project adds to the instructions of My team while the bot follows. It stays
  // here meanwhile, for when the bot follows again.
  more: more.optional(),
  // Only while it follows: why it kept its last setup, or is not there yet.
  held: text.optional(),
});

export type TeamLink = z.infer<typeof teamLink>;

// A checkout that follows My team. Its bots and its workflow are still in their own
// tables, and this says which of them a change of My team replaces.
export const following = z.object({
  sourceId: resourceId,
  bots: z.array(teamLink),
  ownWorkflow: z.literal(true).optional(),
});

export type Following = z.infer<typeof following>;

const copied = bot.shape;

// The bots of a project that become My team.
const copyRequest = z
  .strictObject({
    from: resourceId,
    bots: z
      .array(
        z.strictObject({
          from: id,
          // The one of My team that it replaces, or a new one. The form chooses it once.
          id,
          instructions: copied.instructions,
          name: copied.name,
          settings: copied.settings,
        }),
      )
      .min(1)
      .max(100),
  })
  .refine(({ from }) => from !== teamId)
  .refine(({ bots }) => new Set(bots.map((b) => b.id)).size === bots.length)
  .refine(({ bots }) => new Set(bots.map((b) => b.from)).size === bots.length);

export type CopyRequest = z.infer<typeof copyRequest>;

const [saveBots, deleteBot, renameBots] = botRequest.options;

// One change of the bots or the workflow, of My team or of a project.
export const teamEdit = z.discriminatedUnion("on", [
  z.strictObject({
    on: z.literal("bots"),
    request: z.discriminatedUnion("type", [saveBots, deleteBot, renameBots]),
  }),
  z.strictObject({
    on: z.literal("workflow"),
    request: workflowRequest.refine(({ type }) =>
      ["save", "rule", "place"].includes(type),
    ),
  }),
  z.strictObject({
    on: z.literal("reviewers"),
    request: limitRequest.refine(({ type }) => type === "reviewers"),
  }),
  z.strictObject({ on: z.literal("copy"), request: copyRequest }),
]);

export type TeamEdit = z.infer<typeof teamEdit>;

// How a project starts to follow, bot by bot of My team.
const start = z.strictObject({
  sourceId: resourceId,
  bots: z
    .array(
      z.strictObject({
        from: id,
        // The bot of the project that becomes it. Absent when the project has none.
        id: id.optional(),
        // The project keeps its version, or goes without this bot.
        keep: z.literal(true).optional(),
      }),
    )
    .max(100),
  ownWorkflow: z.literal(true).optional(),
});

export type FollowStart = z.infer<typeof start>;

// What the page showed before the click. See `seenOf` in `shared/follow.ts`. With another
// value or none, Ducky changes nothing and answers with what would change.
const seen = text.regex(/^[a-z0-9]{1,32}$/).optional();

export const teamRequest = z.discriminatedUnion("type", [
  // Changes My team and all the projects that follow it. The edit can come from one of
  // these projects, and `more` is then what that project adds to the bot.
  z.strictObject({
    type: z.literal("all"),
    edit: teamEdit,
    more: more.optional(),
    seen,
  }),
  // Changes one project that follows. What it changes is its own from then on.
  // `more` is as above, for when the bot follows again.
  z.strictObject({
    type: z.literal("here"),
    edit: teamEdit,
    more: more.optional(),
  }),
  z.strictObject({
    type: z.literal("follow"),
    projects: z.array(start).min(1).max(100),
    seen,
  }),
  // How a bot of My team, or the workflow, is in one project. `bot` is its ID in My team.
  z.strictObject({
    type: z.literal("set"),
    sourceId: resourceId,
    bot: id.optional(),
    as: z.enum(["team", "own", "left"]),
    seen,
  }),
  z.strictObject({
    type: z.literal("more"),
    ...{ sourceId: resourceId, bot: id, more },
  }),
  // The project keeps what it has.
  z.strictObject({ type: z.literal("stop"), sourceId: resourceId }),
  // Gives the projects what they miss: a setup that works again, or what an older release
  // changed.
  z.strictObject({ type: z.literal("update"), seen }),
]);

export type TeamRequest = z.infer<typeof teamRequest>;

// What is different, for the owner. Without the two values, only that it is.
const difference = z.object({
  what: text,
  before: text.optional(),
  after: text.optional(),
});

export type Difference = z.infer<typeof difference>;

const named = { id, name: text };

export const teamEffect = z.object({
  sourceId: resourceId,
  bots: z.array(
    z.object({
      ...{ ...named, picture: copied.picture },
      how: z.enum(["added", "changed", "removed"]),
      what: z.array(difference),
    }),
  ),
  workflow: z.array(difference),
  // What this request is about, and that the project does not take.
  keeps: z.array(z.object({ name: text, as: z.enum(["own", "left"]) })),
  held: z.array(z.object({ ...named, why: text })),
  // It lets Ducky merge, and gets its first final check.
  merges: z.literal(true).optional(),
  // Its Chief of Staff starts to answer the blocked agents.
  answers: z.literal(true).optional(),
  // It had no bot, so the choices that it kept for the Chief of Staff go back to the owner.
  resets: z.literal(true).optional(),
  // The bots whose condition to review changes. A planned agent also uses the new one.
  rules: z.array(id).optional(),
});

export type TeamEffect = z.infer<typeof teamEffect>;

// What the answer to a change gives back, so the page shows it at once.
const saved = z.object({
  bots: z.array(bot),
  follows: z.array(following),
  limits,
  workflows: shownWorkflows.pick({
    ...{ saved: true, rules: true, places: true },
    ...{ merging: true, answering: true },
  }),
});

export type TeamSaved = z.infer<typeof saved>;

export const teamAnswer = z.union([
  z.object({ saved }),
  // Nothing changed yet. `changed` when something did since the page showed it.
  z.object({
    confirm: z.object({
      seen: text,
      changed: z.literal(true).optional(),
      projects: z.array(teamEffect),
    }),
  }),
]);

export type TeamAnswer = z.infer<typeof teamAnswer>;
