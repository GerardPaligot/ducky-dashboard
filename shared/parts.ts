// The parts of a review of the Architect: which ones it is asked for, what it is told about
// them, and what is wrong with the ones that it sends. The approved prompt alone says which
// parts are asked, so work that already started does not change.
import { allParts, type Part, type PartRow } from "./schema/parts.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { type Run } from "./schema/workflows.ts";

export const partNames: Record<Part, string> = {
  architecture: "Architecture",
  simplicity: "Simplicity",
  documentation: "Documentation",
};

// How many findings each part can have. The prompt and the server both read it.
export const partLimits: Record<Part, number> = {
  architecture: 5,
  simplicity: 3,
  documentation: 5,
};

// The use that takes a part away from the Architect.
const takenBy: Partial<Record<ProfileId, Part>> = {
  simplifier: "simplicity",
  "docs-reviewer": "documentation",
};

export const partOf = (use?: ProfileId) => use && takenBy[use];

// What an Architect reviews beside reviewers with these uses.
export const partsFor = (uses: readonly (ProfileId | undefined)[]): Part[] => {
  const taken = uses.map(partOf);
  return allParts.filter((part) => !taken.includes(part));
};

// How a prompt names a part. `partsIn` finds it again.
export const partHead = (part: Part) =>
  `Part "${part}", at most ${partLimits[part]}`;

const heads = RegExp(`^Part "(${allParts.join("|")})", at most \\d+`, "gm");

// The parts that a prompt asks for. One from before the parts has none.
export function partsIn(prompt: string): Part[] {
  const named = [...prompt.matchAll(heads)].map(([, name]) => name);
  return allParts.filter((part) => named.includes(part));
}

// The same for a launch. One that the final check asks for a proof looks only at its points,
// although its prompt still has the parts.
export const partsAsked = (
  prompt: string,
  run: Pick<Run, "next"> | undefined,
  requestId: string,
): Part[] =>
  run && !run.next.review?.some((r) => r.requestId === requestId)
    ? []
    : partsIn(prompt);

// What the reviewer is told after its approved prompt, which has no room for it. `where` is
// where its findings go.
export const partRules = (
  parts: readonly Part[],
  where: "ducky" | "pull" | "answer",
) =>
  [
    `Each finding also has exactly one part: ${parts.join(", ")}. The part is not the kind, and both are needed.`,
    parts.includes("simplicity") &&
      "A finding of simplicity says that you did not try the removal.",
    where === "ducky" &&
      `In the JSON, each finding also has its part, such as \`"part":"${parts.at(-1)}"\`.`,
    where === "pull" &&
      `Write the name of the part after the type of the comment, and put its own mark directly after the mark of the finding, before 🤖, such as \`<!-- part:${parts.at(-1)} -->\`.`,
    where === "answer" && "Say the part of each finding in your answer.",
    "If you send a report, its `parts` has one row for each of these parts, also without a finding: what you checked there, and how many findings you left out because of the limit.",
  ]
    .filter(Boolean)
    .join("\n");

// What is wrong with the parts of a review, by the place that has to change. `rows` is absent
// without a report. An agent with an older prompt is asked for no part.
export function problemsOfParts(
  findings: { part?: Part; secret?: boolean }[],
  rows: Pick<PartRow, "part">[] | undefined,
  asked: readonly Part[] = [],
): { at: string; problem: string }[] {
  if (!asked.length) return [];
  const names = asked.join(", ");
  return [
    ...findings.flatMap(({ part }, i) =>
      part && asked.includes(part)
        ? []
        : [{ at: `findings.${i}.part`, problem: `Give one part: ${names}.` }],
    ),
    ...asked.flatMap((part) => {
      // Every secret has to be known.
      const count = findings.filter((f) => f.part === part && !f.secret).length;
      const most = partLimits[part];
      return count > most
        ? [
            {
              at: "findings",
              problem: `The part "${part}" has ${count} findings, and at most ${most} are allowed. Leave out the least important ones.`,
            },
          ]
        : [];
    }),
    ...(rows &&
    (rows.length !== asked.length ||
      asked.some((part) => !rows.some((r) => r.part === part)))
      ? [{ at: "parts", problem: `Give one row for each part: ${names}.` }]
      : []),
  ];
}

// For who corrects a finding, because an Architect does not try what it proposes.
export const removalRule =
  "For a finding that removes code, run the checks after that removal alone. If one fails, undo it and refuse the finding with the reason.";
