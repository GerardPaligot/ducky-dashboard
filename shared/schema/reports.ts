import { z } from "zod";
import { commitId, lineLimit, oneLineOf, text } from "./basics.ts";
import { findingKind } from "./finding-kinds.ts";
import { part, partRow } from "./parts.ts";
import { profiles } from "./profiles.ts";
import { criterionProof, proof, told } from "./proofs.ts";

// What a bot of a workflow says that it checked, and what it did not check. Ducky gets one for
// each launch, whether the bot works on the code service or in Ducky.

// How long one can be, as JSON. The criteria have a limit of their own.
export const reportLimit = 4000;

export const criteriaLimit = 24_000;

const line = oneLineOf(lineLimit);

const checked = z.strictObject({ what: line, how: line, result: line });

const notChecked = z.strictObject({ what: line, why: line });

const criterion = z.strictObject({
  number: z.int().min(1).max(100),
  // In its own words, never a quote of the task.
  about: line,
  state: z.enum(["met", "not met", "not checked"]),
  // Without one, it counts as not checked.
  proof: criterionProof.optional(),
});

export type Criterion = z.infer<typeof criterion>;

// How many bugs one check of the tests adds at most.
export const mostBugs = 10;

// The bugs that it added, one at a time.
const triedBugs = z.strictObject({
  tried: z
    .array(
      z.strictObject({
        // In words, never its code.
        about: line,
        // The test that failed because of it. Absent when none did.
        caughtBy: line.optional(),
      }),
    )
    .max(mostBugs),
  // Those that it had no time for.
  notTried: z.int().min(0).max(mostBugs),
  // The change has no code that a bug could break. Without this, an empty list needs the
  // reason why the tests could not be checked.
  nothingToBreak: z.literal(true).optional(),
});

export type TriedBugs = z.infer<typeof triedBugs>;

// The name of a principle, or "none" for a choice that had none.
const principle = oneLineOf(60);

// The number of a goal before and after the change. `after` is about the commit of the report,
// and `base` is where the branch of the work left the default branch.
const measured = z
  .strictObject({
    goal: oneLineOf(60),
    before: z.number().nullable(),
    after: z.number().nullable(),
    unit: oneLineOf(30),
    base: commitId,
    why: line.optional(),
  })
  .refine((g) => g.why || (g.before !== null && g.after !== null), {
    message: "Say in `why` why there is no number.",
    path: ["why"],
  });

// The instructions and the skills that its bot followed, each from the project or from its
// computer.
const kind = z.enum(["instructions", "skill"]);
const from = z.enum(["project", "computer"]);

// A file of the repository, or the name of a skill.
const followed = z.strictObject({ kind, from, name: line });

// A rule of the project that its bot did not follow.
const notFollowed = z.strictObject({ rule: line, why: line });

// What a reviewer posts on the code service, by the number in its mark. The proof is only
// here.
const said = z.strictObject({
  number: z.int().min(1).max(50),
  kind: findingKind,
  // Only the Architect has parts.
  part: part.optional(),
  about: line,
  proof: proof.optional(),
  secret: z.boolean().optional(),
});

export type Followed = z.infer<typeof followed>;

export type Said = z.infer<typeof said>;

// The findings and the criteria have a limit of their own.
const lengthOf = ({
  criteria: _,
  findings: __,
  ...report
}: {
  criteria?: unknown;
  findings?: unknown;
}) => JSON.stringify(report).length;

const lengthOfCriteria = ({ criteria = [] }: { criteria?: unknown }) =>
  JSON.stringify(criteria).length;

export const sentReport = z
  .strictObject({
    commit: commitId,
    checked: z.array(checked).max(20),
    notChecked: z.array(notChecked).max(20),
    criteria: z.array(criterion).max(60).optional(),
    bugs: triedBugs.optional(),
    // One for each part that its prompt asks for, also without a finding.
    parts: z.array(partRow).max(3).optional(),
    // Only an older prompt asks for the number alone.
    findings: z
      .union([z.int().min(0).max(1000), z.array(said).max(50)])
      .optional(),
    // Only for a project with these files.
    principles: z.array(principle).max(12).optional(),
    goals: z.array(measured).max(6).optional(),
    // Absent from a bot that started before Ducky asked for them.
    followed: z.array(followed).max(12).optional(),
    notFollowed: z.array(notFollowed).max(6).optional(),
  })
  .refine((r) => r.checked.length + r.notChecked.length > 0, {
    message: "Say at least what you checked, or what you did not check.",
  })
  .refine((r) => lengthOf(r) <= reportLimit, {
    error: ({ input }) =>
      `A report has at most ${reportLimit} characters, and this one has ${lengthOf(input as object)}. Shorten it.`,
  })
  .refine((r) => lengthOfCriteria(r) <= criteriaLimit, {
    error: ({ input }) =>
      `\`criteria\` has at most ${criteriaLimit} characters, and this one has ${lengthOfCriteria(input as object)}. Shorten it.`,
    path: ["criteria"],
  });

export type SentReport = z.infer<typeof sentReport>;

// `partly` when something was not checked, and `unchecked` when nothing was.
export const reportState = z.enum(["checked", "partly", "unchecked"]);

export type ReportState = z.infer<typeof reportState>;

const use = z.enum(profiles.map((p) => p.id));

export const localReport = z.object({
  // The launch of its bot, or the message that asked for the commit or the pull request.
  id: z.uuid(),
  runId: z.uuid(),
  botId: z.uuid().optional(),
  profile: use,
  at: z.iso.datetime(),
  commit: commitId,
  state: reportState,
  // How many, only for a reviewer.
  findings: z.number().optional(),
  // Only for a check of the tests. Without a bug, there was nothing to break, or it could not
  // check them, as its state says.
  tests: z
    .object({ caught: z.number(), of: z.number(), notTried: z.number() })
    .optional(),
  principles: z.array(text).optional(),
  // Only `why` is removed with the texts.
  goals: z
    .array(
      z.object({
        goal: text,
        before: z.number().nullable(),
        after: z.number().nullable(),
        ...{ unit: text, base: commitId, why: text.optional() },
      }),
    )
    .optional(),
  // These are removed with the texts of the findings.
  checked: z
    .array(z.object({ what: text, how: text, result: text }))
    .optional(),
  notChecked: z.array(z.object({ what: text, why: text })).optional(),
  followed: z.array(z.object({ kind, from, name: text })).optional(),
  notFollowed: z.array(z.object({ rule: text, why: text })).optional(),
  // What it posts on the code service.
  said: z.array(z.object(said.shape)).optional(),
  parts: z.array(z.object(partRow.shape)).optional(),
  criteria: z
    .array(
      z.object({
        number: z.number(),
        about: text,
        state: criterion.shape.state,
        proof: criterion.shape.proof,
      }),
    )
    .optional(),
  // The numbers of the criteria, which stay when their texts are gone. Absent in a report from
  // before the proofs.
  told: told.optional(),
  bugs: z
    .array(z.object({ about: text, caughtBy: text.optional() }))
    .optional(),
});

export type LocalReport = z.infer<typeof localReport>;

// The same for a list, without a text.
export const reportHead = localReport.omit({
  ...{ checked: true, notChecked: true, criteria: true, said: true },
  ...{ bugs: true, parts: true, principles: true, goals: true },
  ...{ followed: true, notFollowed: true },
});

export type ReportHead = z.infer<typeof reportHead>;

// What the page shows for one bot of a workflow. "missing" when it ended without a report.
export const shownReport = z.object({
  id: z.uuid(),
  // Absent when no bot started it.
  by: z.uuid().optional(),
  use,
  state: z.enum([...reportState.options, "missing"]),
  commit: commitId.optional(),
  findings: z.number().optional(),
  tests: localReport.shape.tests,
});

export type ShownReport = z.infer<typeof shownReport>;
