// The improvements that a project leaves uncorrected until the owner asks: which ones they
// are, and the request of the owner to correct some of them.
import { quotedLines } from "./final.ts";
import { findingMark } from "./marker.ts";
import { removalRule } from "./parts.ts";
import { type Corrects } from "./schema/finding-kinds.ts";
import { type LocalFinding } from "./schema/local.ts";
import { type LocalReport } from "./schema/reports.ts";
import { type Run, type ShownRun } from "./schema/workflows.ts";

// What a reviewer is told about the improvements. One that the final check asks for a proof
// is no step of the workflow, so its findings are corrected as usual.
export const correctsFor = (
  run: Pick<Run, "corrects" | "next"> | undefined,
  requestId: string,
): Corrects =>
  run?.next.review?.some((r) => r.requestId === requestId)
    ? (run.corrects ?? "all")
    : "all";

// In Ducky, whether nobody was asked to correct it.
export const isHeld = ({
  answer,
  askedAt,
  toRead,
}: Pick<LocalFinding, "answer" | "askedAt" | "toRead">) =>
  !!toRead && !askedAt && !answer;

// The ID of a finding that has a mark of its own, the same as the one of a finding in Ducky.
export const resultKey = ({
  launch,
  number,
}: {
  launch?: string;
  number?: number;
}) => (launch && number ? `${launch}.${number}` : undefined);

// On the code service, those that nobody was asked to correct.
export function toReadIn({
  improved = [],
  result,
}: Pick<Run, "improved" | "result">) {
  const sent = new Set(improved.flatMap((i) => i.findings));
  return (result?.toRead ?? []).filter((id) => !sent.has(id));
}

// How many the owner can still read and send.
export const toReadOf = (
  run: Pick<ShownRun, "improved" | "local" | "result">,
) => (run.local ? run.local.toRead : toReadIn(run).length);

export const lastImproved = ({ improved }: Pick<Run, "improved">) =>
  improved?.at(-1);

// Whether the author still has to correct the last ones.
export const isImproving = (run: Pick<Run, "improved">) => {
  const last = lastImproved(run);
  return !!last && !last.done;
};

// The launch that corrects findings on the code service now, or that did it last. After a
// reviewer that started later, it is the approved fix, which can still start once.
export const fixOf = (run: Pick<Run, "improved" | "late" | "next">) =>
  (run.late && !isImproving(run) ? undefined : lastImproved(run)?.requestId) ??
  run.next.fix?.requestId;

// What the author gets. The mark is enough to find each one on the pull request.
export const improvementText = (findings: string[], reports: LocalReport[]) =>
  [
    "The owner asks for these improvements of the review:",
    ...findings.flatMap((id) => {
      const [launch, place] = id.split(".");
      const number = Number(place);
      const about = reports
        .find((r) => r.id === launch)
        ?.said?.find((s) => s.number === number)?.about;
      return [
        `- ${findingMark(launch, number, "improvement")}`,
        ...(about ? quotedLines(about) : []),
      ];
    }),
    "Find each mark in the text of the reviews of this pull request. It has no thread, so do not answer it there: say in your answer here what you did, or why not.",
    removalRule,
  ].join("\n");
