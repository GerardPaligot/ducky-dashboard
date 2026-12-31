import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { block } from "./blocks.ts";
import { bot } from "./bots.ts";
import { askReason, decisions, words } from "./checks.ts";
import { later } from "./later.ts";
import { reviewRule } from "./rules.ts";
import { always, approvedLaunch, instructions, version } from "./launch.ts";
import { queue } from "./limits.ts";
import { taskId } from "./tasks.ts";
import { approvedChief } from "./talks.ts";
import { orchestratorId } from "./tools.ts";
import { early } from "./early.ts";
import { corrects } from "./finding-kinds.ts";
import { chooser } from "./reviewer-choice.ts";

const copy = z.object({ text: z.string(), version });

const at = z.iso.datetime();

// How the design step ended. The first two count only once the launch of the builder is
// known, because a crash can come between them.
const end = z.discriminatedUnion("kind", [
  copy.extend({
    ...{ kind: z.literal("approved"), at },
    // The Chief of Staff approved it. Its reason is in its check.
    by: z.literal("lead").optional(),
  }),
  z.object({ kind: z.literal("skipped"), at }),
  z.object({ kind: z.literal("stopped"), at }),
]);

export type DesignEnd = z.infer<typeof end>;

// What a teammate thinks of a design, in a file beside it.
const opinion = z.object({
  // The request ID of the launch of the teammate.
  id: z.uuid(),
  path: text,
  // The design that it is about.
  version,
  // The request ID of the message that sent it to the designer. It counts only once that
  // launch is known.
  message: z.uuid().optional(),
});

export type Opinion = z.infer<typeof opinion>;

// What the Chief of Staff recommends when it asks the owner. It never starts by itself.
const advice = z.discriminatedUnion("do", [
  z.strictObject({ do: z.literal("approve") }),
  // For the designer. The owner can change it.
  z.strictObject({ do: z.literal("send"), message: words }),
]);

// What the Chief of Staff sends to Ducky about a design, once. `version` is the text that it
// read.
export const designVerdict = z.discriminatedUnion("answer", [
  z.strictObject({
    answer: z.literal("approve"),
    ...{ version, reason: words, decisions },
  }),
  z.strictObject({
    answer: z.literal("change"),
    // For the designer.
    message: words,
    ...{ version, reason: words, decisions },
  }),
  z.strictObject({
    answer: z.literal("ask"),
    ...{ because: askReason, question: words, recommend: advice },
    ...{ version, reason: words, decisions },
  }),
]);

export type DesignVerdict = z.infer<typeof designVerdict>;

// One look of the Chief of Staff at a design.
const designCheck = z.object({
  // The launch of the message to its conversation, which is the proof that it got it.
  id: z.uuid(),
  // The text that it is about.
  version,
  at,
  // Absent until then, and when it gave none.
  answer: z
    .object({
      kind: z.enum(["approve", "change", "ask"]),
      ...{ at, reason: text, decisions: z.array(text).optional() },
      message: text.optional(),
      ...{ because: askReason.optional(), question: text.optional() },
      recommend: advice.optional(),
    })
    .optional(),
  // The launch of the message with the changes to the designer.
  sent: z.uuid().optional(),
  // Why the owner decides instead, whatever the answer was.
  asked: text.optional(),
  // When that happened. Absent for one from before this field.
  askedAt: at.optional(),
  // How long its question waits for the owner. An older release drops it.
  later: later.optional(),
  // When the time of the owner was over, if the Chief of Staff read it because of that. It
  // stays when the next version waits for the owner again.
  unanswered: at.optional(),
});

export type DesignCheck = z.infer<typeof designCheck>;

// One time that the builder said that the design cannot work.
const designReturn = z.object({
  // The launch of the message to the designer.
  id: z.uuid(),
  at,
  // What the builder wrote.
  reason: text,
  // The approved text that it is about, or a later one that changed before the builder got
  // it.
  version,
  // The launch of the message that gives the builder the new version.
  go: z.uuid().optional(),
  // Why it is over without a new version. The owner answers the builder then.
  failed: text.optional(),
  // The builder went on after that.
  settled: z.literal(true).optional(),
});

export type DesignReturn = z.infer<typeof designReturn>;

// What holds back the next message or start, and since when it waits for a place.
const hold = z.object({
  note: text.optional(),
  queue: queue.optional(),
  // Since when something else than the owner holds it back.
  since: z.iso.datetime().optional(),
  // Ducky cannot check the design at all.
  unseen: z.literal(true).optional(),
});

export type DesignHold = z.infer<typeof hold>;

// The design of one task, as Ducky keeps it.
export const design = z.object({
  // The request ID of the launch of its designer.
  id: z.uuid(),
  projectId: z.uuid(),
  taskId,
  title: text,
  // In the worktree, with "/" between its parts.
  path: text,
  createdAt: at,
  // The builder and its next steps, as the owner chose them at the start.
  build: approvedLaunch,
  always,
  // The reviewers that the owner turned on by hand. A rule can still skip them.
  byHand: always,
  // What the owner told the designer.
  direction: instructions.optional(),
  // Its bots as they were then.
  bots: z.array(bot),
  // The last one is the one to show. The files of the others stay hidden.
  opinions: z.array(opinion).optional(),
  // The times when its designer asked something instead of writing it, the latest last.
  blocks: z.array(block).optional(),
  // What the last one waits for.
  waits: z
    .object({
      note: text.optional(),
      queue: queue.optional(),
      since: z.iso.datetime().optional(),
    })
    .optional(),
  // Ducky was restored from a copy since it started. Until the owner answered its designer,
  // the Chief of Staff does not.
  restored: z.literal(true).optional(),
  // When its reviewers are needed, as the owner approved it with a plan.
  rules: z.array(reviewRule).optional(),
  // What its workflow corrects, as the project said when the owner started or approved it.
  corrects: corrects.optional(),
  // The same for who chooses its reviewers.
  chooses: chooser.optional(),
  // The code that is not merged yet and that its worktree started from. The run of its builder
  // has it once that started.
  early: early
    .pick({ start: true, depth: true, from: true, opens: true })
    .optional(),
  // The looks of the Chief of Staff, the latest last. Absent for a design from before it
  // could approve one, and the owner decides about that.
  checks: z.array(designCheck).optional(),
  // The latest last.
  returns: z.array(designReturn).optional(),
  // How long this version waits for the approval of the owner. An older release drops it.
  later: later.extend({ version }).optional(),
  hold: hold.optional(),
  // Absent while nobody decided.
  end: end.optional(),
});

export type Design = z.infer<typeof design>;

export const designState = z.discriminatedUnion("kind", [
  // `unread` when the tool does not answer, so nothing is known.
  z.object({
    kind: z.literal("working"),
    note: text.optional(),
    unread: z.literal(true).optional(),
    // The Chief of Staff looks at its question.
    looked: z.literal(true).optional(),
  }),
  // It waits for the owner.
  z.object({
    kind: z.literal("review"),
    version,
    // Of the part for who approves it.
    words: z.number(),
    // The run of the designer failed, so this may be only a part.
    failed: z.literal(true).optional(),
  }),
  // The designer ended without a design that Ducky can show. With `asks`, it has a question
  // for the owner, which can also be inside its turn.
  z.object({
    kind: z.literal("missing"),
    reason: text,
    failed: z.literal(true).optional(),
    asks: z.literal(true).optional(),
  }),
  // `changed` when the file has another text now. `note` when it has none that Ducky can
  // show.
  z.object({
    kind: z.literal("approved"),
    at,
    changed: z.literal(true).optional(),
    note: text.optional(),
  }),
  z.object({ kind: z.literal("skipped"), at }),
  z.object({ kind: z.literal("stopped"), at }),
]);

export type DesignState = z.infer<typeof designState>;

const by = z.object({
  // Absent until a tool lists it.
  agentId: resourceId.optional(),
  botId: z.uuid().optional(),
  orchestrator: orchestratorId,
});

const opinionState = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("working"),
    note: text.optional(),
    unread: z.literal(true).optional(),
  }),
  z.object({
    kind: z.literal("ready"),
    // The run of the teammate failed, so this may be only a part.
    failed: z.literal(true).optional(),
  }),
  // The teammate ended without an opinion that Ducky can show.
  z.object({
    kind: z.literal("missing"),
    reason: text,
    failed: z.literal(true).optional(),
  }),
]);

export type OpinionState = z.infer<typeof opinionState>;

// What the page shows of it, without its text and the prompts.
export const shownDesign = design
  .omit({
    ...{ build: true, direction: true, bots: true, end: true },
    ...{ opinions: true, always: true, waits: true, restored: true },
    ...{ rules: true, corrects: true, hold: true, early: true },
    ...{ byHand: true, chooses: true },
  })
  .extend({
    state: designState,
    // Who decides now. Absent once somebody did.
    decides: z.enum(["you", "lead"]).optional(),
    // What the Chief of Staff or the start of the builder waits for.
    note: text.optional(),
    // Present when that waits for a place, an account or a tool.
    queue: queue.optional(),
    // It approved this text, and the builder starts once it can.
    starting: z.literal(true).optional(),
    // Why the builder waits for the owner, when it has no workflow that says it.
    stuck: text.optional(),
    // The Chief of Staff approved it.
    byLead: z.literal(true).optional(),
    designer: by,
    // Absent while nobody gave one.
    opinion: opinion
      .pick({ id: true, version: true })
      .extend({
        by,
        // Absent in the overview once the builder started.
        state: opinionState.optional(),
        sentAt: at.optional(),
      })
      .optional(),
    builder: z.object({ requestId: z.uuid(), botId: z.uuid().optional() }),
    // Absent when its builder has no final check.
    chief: approvedChief.optional(),
  });

export type ShownDesign = z.infer<typeof shownDesign>;

// A design with its text, read just now.
export const designDetail = z.object({
  design: shownDesign,
  // Absent when there is no file that Ducky can show.
  now: copy.optional(),
  // What the owner approved last for this task. `earlier` when it was another design.
  approved: copy.extend({ at, earlier: z.literal(true).optional() }).optional(),
  // The second opinion. `message` is what the designer gets, and `unsendable` why it
  // cannot get it now.
  opinion: copy
    .extend({ message: text, unsendable: text.optional() })
    .optional(),
  // The place of the file on the Mac. Absent once its worktree is gone.
  file: text.optional(),
  // Why the builder cannot start now, with or without a design. After the approval, why
  // a new version cannot replace the copy now.
  blocked: text.optional(),
  // What the owner has to know before the start.
  notes: z.array(text),
});

export type DesignDetail = z.infer<typeof designDetail>;

export const designRequest = z.discriminatedUnion("type", [
  // Starts the designer, and keeps the builder for later.
  z.strictObject({
    type: z.literal("start"),
    request: approvedLaunch.omit({ workflow: true }),
    ...{ build: approvedLaunch, always, byHand: always },
  }),
  // Starts the builder with this text. Once it started, only replaces the copy.
  z.strictObject({ type: z.literal("approve"), id: z.uuid(), version }),
  // Starts the builder without a design.
  z.strictObject({ type: z.literal("skip"), id: z.uuid() }),
  // Sends the words of the owner to the designer, who changes the design.
  z.strictObject({
    type: z.literal("change"),
    ...{ id: z.uuid(), requestId: z.uuid(), version, text: words },
  }),
  z.strictObject({ type: z.literal("stop"), id: z.uuid() }),
  // Starts a teammate who challenges the design.
  z.strictObject({
    type: z.literal("challenge"),
    id: z.uuid(),
    request: approvedLaunch.omit({ workflow: true }),
  }),
  // Sends the opinion with this text to the designer, with the message that the owner saw.
  z.strictObject({
    type: z.literal("send"),
    id: z.uuid(),
    requestId: z.uuid(),
    version,
    message: text,
  }),
  // Shows the file in its tool, on the Mac.
  z.strictObject({ type: z.literal("open"), id: z.uuid() }),
]);

export type DesignRequest = z.infer<typeof designRequest>;
