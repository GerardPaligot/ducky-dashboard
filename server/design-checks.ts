// What the Chief of Staff reads about a design, and its one answer. `approvals.ts` decides
// what follows.
import { approvePath, changeLimit, changesOf } from "../shared/approval.ts";
import { howToAsk } from "../shared/asking.ts";
import { countWords } from "../shared/designs.ts";
import { decisionLimits, reasonLimit } from "../shared/schema/checks.ts";
import {
  type Design,
  type DesignCheck,
  type DesignVerdict,
} from "../shared/schema/designs.ts";
import { type DesignKey } from "./access.ts";
import { type Context } from "./context.ts";
import { approverIn, decisionOn } from "./decisions.ts";
import { hashOf, withoutAddresses } from "./leads.ts";
import { Refusal } from "./refusal.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Stores } from "./storage/index.ts";
import { isAtWork } from "./turns.ts";

export const howToApprove = {
  send: "One of these as JSON, once.",
  approve: {
    ...{ answer: "approve", version: "<version>" },
    ...{ reason: "…", decisions: ["…"] },
  },
  change: {
    ...{ answer: "change", version: "<version>", message: "…" },
    ...{ reason: "…", decisions: ["…"] },
  },
  ask: {
    ...{ answer: "ask", version: "<version>", because: howToAsk.because },
    ...{ question: "…", reason: "…", decisions: ["…"] },
    recommend: { do: "approve or send", message: "…" },
  },
  because: howToAsk.reasons,
  rules: [
    "The version is the one of the design that you read here.",
    "Ducky refuses ask without one of the reasons in `because`. For anything else, decide yourself with approve or change.",
    "In recommend, message is only for send.",
    `Each text has at most ${reasonLimit} characters. \`decisions\` has at most ${decisionLimits.count} sentences of ${decisionLimits.length} characters, and is empty if you decided nothing.`,
  ],
};

// The design that this key belongs to, as long as its look is the last one.
export function findDesignCheck(
  { checks, designs }: Pick<Stores, "checks" | "designs">,
  key: string,
): DesignKey | undefined {
  const checkId = checks.ownerOf(hashOf(key));
  const design =
    checkId && designs.latest().find((d) => d.checks?.at(-1)?.id === checkId);
  return design ? { designId: design.id, checkId } : undefined;
}

const over = () =>
  refuse(401, "This look is over, so its answer changes nothing. Stop here.");

const noFile = () =>
  refuse(
    409,
    "Ducky cannot read the file of this design now. Somebody can be changing it. Wait a minute, then read again.",
  );

function waitingFor(
  ducky: Context,
  { checkId, designId }: DesignKey,
): { design: Design; check: DesignCheck } | undefined {
  const design = ducky.designs.get(designId);
  const check = design?.checks?.at(-1);
  const sourceId = ducky.projects
    .list()
    .find((p) => p.id === design?.projectId)?.sourceId;
  return design &&
    sourceId &&
    check?.id === checkId &&
    !check.answer &&
    !check.asked &&
    !decisionOn(design, ducky.projects) &&
    approverIn(ducky, sourceId).by === "lead"
    ? { design, check }
    : undefined;
}

// Whoever has the key of a turn that ended is not that agent. Undefined then, and once
// something else happened to the design.
async function open(ducky: Context, key: DesignKey) {
  if (!waitingFor(ducky, key)) return;
  const { designEngine, directory, projects, workflowEngine } = ducky;
  const catalog = await directory();
  const record = projects.assignment(key.checkId);
  if (!isAtWork(await workflowEngine.turnOf(record, catalog))) return;
  try {
    const { heard, now, place } = await designEngine.find(
      key.designId,
      catalog,
    );
    const found = waitingFor(ducky, key);
    return found && { ...found, heard, now, place };
  } catch (error) {
    if (error instanceof Refusal && error.status !== 502) return;
    throw error;
  }
}

const change = (ducky: Context, design: Design, check: DesignCheck) =>
  ducky.designs.change(design.id, {
    checks: [...design.checks!.slice(0, -1), check],
  });

const sameAnswer = (
  { answer: known, version }: DesignCheck,
  value: DesignVerdict,
) =>
  !!known &&
  known.kind === value.answer &&
  version === value.version &&
  known.reason === value.reason &&
  known.message === ("message" in value ? value.message : undefined) &&
  known.question === ("question" in value ? value.question : undefined);

export async function receiveDesignVerdict(
  ducky: Context,
  key: DesignKey,
  value: DesignVerdict,
): Promise<Answer> {
  // The first answer counts. The same one again is a retry after a lost response.
  const known = () => {
    const check = ducky.designs
      .get(key.designId)
      ?.checks?.find((c) => c.id === key.checkId);
    if (!check?.answer) return;
    return sameAnswer(check, value)
      ? ok()
      : refuse(409, "Ducky already has another answer about this design.");
  };
  const before = known();
  if (before) return before;
  const found = await open(ducky, key);
  // Something can have happened while the tools answered.
  const meanwhile = known();
  if (meanwhile) return meanwhile;
  if (!found) return over();
  const { check, design, now } = found;
  if (!now) return noFile();
  if (value.version !== now.version || value.version !== check.version)
    return refuse(
      409,
      "The design is not the one that you read. Read it again here, then answer about the new version.",
    );
  if (value.answer === "change" && changesOf(design.checks) >= changeLimit)
    return refuse(
      409,
      `You already asked for changes ${changeLimit} times. Answer approve or ask.`,
    );
  const { answer: kind, version: _, decisions, ...words } = value;
  change(ducky, design, {
    ...check,
    answer: {
      ...{ kind, at: new Date().toISOString(), ...words },
      decisions: decisions.length ? decisions : undefined,
    },
  });
  return ok();
}

// What became of a design, for an agent that reads it.
export const designHistory = ({ checks = [], returns = [] }: Design) => ({
  chiefOfStaff: checks.flatMap(({ answer, asked, version }) =>
    answer || asked
      ? [
          {
            ...{ version, at: answer?.at, answer: answer?.kind },
            ...{ reason: answer?.reason, decisions: answer?.decisions },
            ...{ message: answer?.message, question: answer?.question },
            theOwnerDecidesBecause: asked,
          },
        ]
      : [],
  ),
  theBuilderSaidThatItCannotWork: returns.map(({ at, reason, version }) => ({
    ...{ at, version, reason },
  })),
});

export async function describeDesign(
  ducky: Context,
  key: DesignKey,
): Promise<Answer> {
  const found = await open(ducky, key);
  if (!found) return over();
  const { check, design, heard, now, place } = found;
  if (!now || !place) return noFile();
  // Its answer is about what it reads here.
  if (check.version !== now.version)
    change(ducky, design, { ...check, version: now.version });
  return ok(
    withoutAddresses({
      readAt: new Date().toISOString(),
      task: { id: design.taskId, title: design.title },
      ownerSaidToTheArchitect: design.direction || undefined,
      design: {
        ...{ version: now.version, text: now.text },
        file: design.path,
        wordsOfTheFirstPart: countWords(now.text),
      },
      worktree: place,
      secondOpinion: heard?.text?.text,
      earlier: designHistory(design),
      changesThatYouCanStillAskFor: Math.max(
        0,
        changeLimit - changesOf(design.checks),
      ),
      how: howToApprove,
      only: `This key opens ${approvePath} and nothing else.`,
    }),
  );
}
