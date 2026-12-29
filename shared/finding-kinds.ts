import { codeOf } from "../services/index.ts";
// The kind and the proof of a finding: what a reviewer is told about them, what is wrong with
// the ones that it sends, and how the page counts them.
import { findingMark } from "./marker.ts";
import { type Corrects, type FindingKind } from "./schema/finding-kinds.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { type Proof } from "./schema/proofs.ts";
import { gapOf } from "./testing.ts";

export const kindNames: Record<FindingKind, string> = {
  bug: "Bug",
  test: "Missing test",
  improvement: "Improvement",
};

export const correctsNames: Record<Corrects, string> = {
  all: "Correct everything",
  bugs: "Correct bugs and missing tests",
};

// What a reviewer is told after its approved prompt, when it starts. `where` is where its
// findings go: to Ducky, to the pull request, or only in its answer.
export function kindRules({
  corrects,
  profile,
  repository,
  requestId,
  where,
}: {
  profile: ProfileId;
  requestId: string;
  where: "ducky" | "pull" | "answer";
  corrects: Corrects;
  repository?: string;
}) {
  const { name } = codeOf(repository);
  const pull = where === "pull";
  return [
    "Rules for each finding. They replace what is said above about the same point.",
    "Each finding has one kind. `bug`: something goes wrong, and you prove it. `test`: a test is missing. `improvement`: all the rest, also a rule of the project that is not followed, unless you prove that something goes wrong.",
    "A bug needs a proof: `run` is a command and what it printed, `steps` is the steps in the product and what happened, `code` is the input and the path in the code, and the wrong result. If you may only read, use `code`. Its two texts have one line and at most 300 characters each.",
    "Without a proof it is no bug. Look further, or name it as a suspicion in your answer here, and do not send or post it.",
    "A proof never has the value of a secret, and never the steps to use a security problem: say only how the code reaches it.",
    "A secret in a commit is always a bug, needs no proof, and is never an improvement.",
    where === "ducky" &&
      'In the JSON, each finding also has `"kind":"bug"` and, for a bug, `"proof":{"way":"code","how":"…","result":"…"}`. A secret also has `"secret":true`.',
    pull &&
      `Number your findings from 1. End each one with its own mark, such as \`${findingMark(requestId, 1, "bug")} 🤖\`, in the place of the mark above. Never put the proof on ${name}.`,
    pull &&
      "Put a bug, also a secret, or a missing test always on a line of the diff, the closest one if it has none. If a line is refused, use the closest one that is accepted. Never put one of them in the text of the review.",
    pull &&
      corrects === "bugs" &&
      "Put every improvement in the text of the review, one on each line with its mark, and never on a line of the diff. This is allowed also if the text above says no other text. Leave out one that the text of an earlier review has.",
    pull &&
      gapOf(profile) &&
      "The sentence about what you could not check keeps the mark above, without a number.",
    where === "answer" &&
      "Say the kind and the proof of each finding in your answer.",
  ]
    .filter(Boolean)
    .join("\n");
}

// What is wrong with the kind and the proof of a finding, by the field that has to change.
// An agent with an older prompt does not know the kinds.
export function problemsOfFinding(
  {
    kind,
    proof,
    secret,
  }: { kind?: FindingKind; proof?: Proof; secret?: boolean },
  needsKind: boolean,
): { at: "kind" | "proof"; problem: string }[] {
  if (!kind)
    return needsKind
      ? [
          {
            at: "kind",
            problem: "Say if it is a bug, a test or an improvement.",
          },
        ]
      : [];
  if (secret)
    return kind === "bug"
      ? []
      : [
          {
            at: "kind",
            problem: "A secret is a bug. Give it this kind, also in its mark.",
          },
        ];
  return kind === "bug" && !proof
    ? [
        {
          at: "proof",
          problem:
            "A bug needs a proof. Without one, it is a suspicion for your answer, so leave it out here.",
        },
      ]
    : [];
}

const plural = (count: number, one: string) =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

export const toReadLine = (count: number) =>
  `${plural(count, "improvement")} to read`;

// Such as "2 bugs corrected · 3 improvements to read". Empty without a kind.
export const kindsLine = (
  corrected: Record<FindingKind, number>,
  toRead: number,
) =>
  [
    ...(["bug", "test", "improvement"] as const).map(
      (kind) =>
        corrected[kind] > 0 &&
        `${plural(corrected[kind], kindNames[kind].toLowerCase())} corrected`,
    ),
    toRead > 0 && toReadLine(toRead),
  ]
    .filter(Boolean)
    .join(" · ");
