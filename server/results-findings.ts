// What Ducky keeps of a finding, from the code service or from a review in Ducky.
import { bugTestUses } from "../shared/bug-tests.ts";
import { chatJobs } from "../shared/chat.ts";
import { type Findings, type Thread } from "../shared/findings.ts";
import { isHeld, resultKey } from "../shared/improvements.ts";
import { type LocalFinding } from "../shared/schema/local.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { type Fate } from "../shared/schema/results.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { talkJob } from "../shared/talks.ts";
import { type SavedFinding } from "./storage/results.ts";

// Conversations are no step of the work, and a test on known bugs is no work at all.
export const noWork: ProfileId[] = [...chatJobs, talkJob, ...bugTestUses];

// `unasked` is only for the page, because it changes with a click.
export type Known = SavedFinding & { unasked?: true };

export const fateOf = ({ answered, fix, resolved }: Thread): Fate =>
  fix ? "fixed" : answered ? "refused" : resolved ? "closed" : "open";

// The same for a finding of a review in Ducky.
export const fateIn = ({ answer }: Pick<LocalFinding, "answer">): Fate =>
  answer?.kind ?? "open";

export const toSaved = (finding: LocalFinding): Known => ({
  ...{ id: finding.id, at: finding.at, launch: finding.reviewer },
  fate: fateIn(finding),
  commit: finding.answer?.kind === "fixed" ? finding.answer.commit : undefined,
  ...{ kind: finding.kind, part: finding.part },
  unasked: isHeld(finding) || undefined,
});

// What Ducky keeps of the findings that the code service has now.
export function toSave({ texts = [], threads }: Findings) {
  const threaded = threads.flatMap((thread): SavedFinding[] => {
    const { at, fix, id, kind, launch, number, part } = thread;
    if (!at) return [];
    return [
      {
        ...{ id: String(id), at, launch, number, kind, part },
        ...{ fate: fateOf(thread), commit: fix },
      },
    ];
  });
  return [
    ...threaded,
    // The commit of its review fixes nothing.
    ...texts.map(({ commit: _, ...text }): SavedFinding => ({
      ...text,
      fate: "unknown",
    })),
  ];
}

// Whether a reviewer only wrote it down, as the project wants, and nobody sent it since.
// `run` is the workflow of its reviewer.
export function isUnasked(
  { kind, launch, number, review }: SavedFinding,
  run?: Pick<Run, "corrects" | "improved" | "next">,
) {
  const key = resultKey({ launch, number });
  return (
    !!key &&
    !!review &&
    kind === "improvement" &&
    run?.corrects === "bugs" &&
    !!run.next.review?.some((r) => r.requestId === launch) &&
    !run.improved?.some((i) => i.findings.includes(key))
  );
}
