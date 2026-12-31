import { z } from "zod";
import { oneLineOf, resourceId, text } from "./basics.ts";
import { bot, botRequest } from "./bots.ts";
import { savedHarness } from "./harness.ts";
import { instructionLimit, instructions } from "./launch.ts";
import { limitRequest, limits } from "./limits.ts";
import { shownWorkflows, workflowRequest } from "./workflows.ts";

// The first team. Where a team is kept, among the checkouts. A checkout has a path, so none
// has the ID of a team.
export const teamId = "my-team" as const;

const id = z.uuid();

const newTeam = z.templateLiteral(["team-", z.uuid()]);

export const teamRef = z.union([z.literal(teamId), newTeam]);

export type TeamRef = z.infer<typeof teamRef>;

export const isTeamId = (sourceId: string): sourceId is TeamRef =>
  teamRef.safeParse(sourceId).success;

const teamName = oneLineOf(60);

export const team = z.object({
  id: teamRef,
  name: teamName,
  // The owners on the code service, in lower case, that chose this team last. Each one is in
  // the list of one team at most.
  owners: z.array(text).optional(),
});

export type NamedTeam = z.infer<typeof team>;

const more = instructions.max(instructionLimit.project);

// One bot of a team in a project that follows it.
export const teamLink = z.object({
  // The bot of the team.
  from: id,
  // The bot of the project. It keeps this ID also while it is left out, so it comes back
  // with its history.
  id,
  // Absent while it follows. "own" is a version of the project, and "left" is not there.
  as: z.enum(["own", "left"]).optional(),
  // What this project adds to the instructions of the team while the bot follows. It stays
  // here meanwhile, for when the bot follows again.
  more: more.optional(),
  // Only while it follows: why it kept its last setup, or is not there yet.
  held: text.optional(),
});

export type TeamLink = z.infer<typeof teamLink>;

// A checkout that follows a team. Its bots and its workflow are still in their own
// tables, and this says which of them a change of the team replaces.
export const following = z.object({
  sourceId: resourceId,
  // An older release followed only the first one, and wrote no team.
  team: teamRef.default(teamId),
  bots: z.array(teamLink),
  ownWorkflow: z.literal(true).optional(),
});

export type Following = z.infer<typeof following>;

const copied = bot.shape;

// The bots of a project or of another team that become a team.
const copyRequest = z
  .strictObject({
    from: resourceId,
    to: teamRef,
    bots: z
      .array(
        z.strictObject({
          from: id,
          // The one of the team that it replaces, or a new one. The form chooses it once.
          id,
          instructions: copied.instructions,
          name: copied.name,
          settings: copied.settings,
        }),
      )
      .min(1)
      .max(100),
  })
  .refine(({ from, to }) => from !== to)
  .refine(({ bots }) => new Set(bots.map((b) => b.id)).size === bots.length)
  .refine(({ bots }) => new Set(bots.map((b) => b.from)).size === bots.length);

export type CopyRequest = z.infer<typeof copyRequest>;

const [saveBots, deleteBot, renameBots] = botRequest.options;

// One change of the bots or the workflow, of a team or of a project.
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

// How a project starts to follow, bot by bot of the team.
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
  // The versions of the project from its earlier team that no new bot replaces, and that
  // stay. Then only this project has them.
  stay: z.array(id).max(100).optional(),
});

export type FollowStart = z.infer<typeof start>;

// What the page showed before the click. See `seenOf` in `shared/follow.ts`. With another
// value or none, Ducky changes nothing and answers with what would change.
const seen = text.regex(/^[a-z0-9]{1,32}$/).optional();

export const teamRequest = z.discriminatedUnion("type", [
  // A new team, from nothing or from the bots of a place. The page makes its ID.
  z
    .strictObject({
      type: z.literal("create"),
      team: z.strictObject({
        id: newTeam,
        name: teamName,
      }),
      copy: copyRequest.optional(),
    })
    .refine(({ copy, team }) => !copy || copy.to === team.id),
  z.strictObject({
    type: z.literal("rename"),
    ...{ team: teamRef, name: teamName },
  }),
  // Refused while a project follows it.
  z.strictObject({ type: z.literal("remove"), team: teamRef }),
  // Changes a team and all the projects that follow it. The edit can come from one of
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
    team: teamRef,
    projects: z.array(start).min(1).max(100),
    seen,
  }),
  // How a bot of its team, or the workflow, is in one project. `bot` is its ID in the team.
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
  z.strictObject({ type: z.literal("update"), team: teamRef, seen }),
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
  answers: z.literal([true, "later"]).optional(),
  // It had bots, and who merges goes from the Chief of Staff back to the owner, because the
  // workflow has no final check any more.
  mergesYou: z.literal(true).optional(),
  // It had bots, and the owner answers its blocked agents instead of the Chief of Staff.
  answersYou: z.literal(true).optional(),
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
  harnesses: z.array(savedHarness).optional(),
  limits,
  teams: z.array(team),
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
