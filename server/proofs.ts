// The list of the success criteria of a workflow: what its bots and its final check get, and
// what Ducky takes back.
import { isDeepStrictEqual } from "node:util";
import { fixedCriteria } from "../shared/final.ts";
import { leakOf } from "../shared/local.ts";
import {
  countRows,
  keptRows,
  problemsOfList,
  proofRows,
  textsOfProof,
  type ListFacts,
  type Problem,
  type ProofList,
  type ProofRow,
} from "../shared/proofs.ts";
import { type LocalReport, type ReportHead } from "../shared/schema/reports.ts";
import {
  type CheckProof,
  type ProofCounts,
  type SentRow,
} from "../shared/schema/proofs.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { type CheckKey } from "./access.ts";
import { type Context } from "./context.ts";
import { pathsIn } from "./reports.ts";
import { filesAt, titlesFor } from "./reviews.ts";
import { type Stores } from "./storage/index.ts";
import { rooted } from "./located.ts";
import { type HiddenTitle } from "../shared/lessons.ts";

export const nameIn = ({ bots }: Pick<Stores, "bots">, id?: string) =>
  bots.list().find((b) => b.id === id)?.name ?? "The agent without a bot";

export type KnownList = ProofList & {
  fixed: string[];
  last?: CheckProof;
  reports: LocalReport[];
};

export function listOf(
  { local }: Pick<Stores, "local">,
  run: Pick<Run, "cleanup" | "id" | "lessons" | "repair">,
): KnownList {
  const fixed = fixedCriteria(run);
  const reports = local.reports(run.id);
  const last = local.proof(run.id);
  return { ...proofRows({ reports, last, fixed }), fixed, last, reports };
}

// The time of what Ducky keeps now. Two of the same millisecond have no order.
export const laterThan = (...times: (string | undefined)[]) =>
  new Date(
    Math.max(Date.now(), ...times.flatMap((t) => (t ? Date.parse(t) + 1 : []))),
  ).toISOString();

// The list for a Chief of Staff, with every proof of each line. `head` is the commit that it
// looks at.
export function describeProof(
  ducky: Pick<Stores, "bots" | "local">,
  run: Run,
  head: string | undefined,
) {
  const { fixed, rows } = listOf(ducky, run);
  const nameOf = ({ botId, profile }: NonNullable<ProofRow["by"]>) =>
    profile === "final-checker"
      ? "An earlier final check"
      : nameIn(ducky, botId);
  return {
    // Those of a repair and of the rules never change.
    ...(fixed.length > 0 && { onlyThese: true }),
    lines: rows.map(({ alone, by, commit, proofs, ...row }) => ({
      ...{ number: row.number, about: row.about, state: row.state },
      ...{ why: row.why, from: row.from, of: row.of },
      // The other ones are in `proofs`.
      ...(by?.profile === "final-checker" && { proof: row.proof }),
      ...(by && { bot: nameOf(by), commit, alone }),
      proofs: proofs.map(({ by, commit, ...one }) => ({
        ...{ from: one.from, of: one.of, about: one.about },
        ...{ bot: nameOf(by), works: one.works, commit },
        ofThisCommit: head && commit === head,
        ...{ alone: one.alone, proof: one.proof },
      })),
    })),
  };
}

// What the code service has now. Undefined also when it does not answer.
export async function pullOf(
  { projects, services }: Pick<Context, "projects" | "services">,
  { projectId, pull }: Run,
) {
  const project = projects.list().find((p) => p.id === projectId);
  if (!pull || !project) return;
  return services
    .readOpenPR(project.repository, pull.number)
    .catch(() => undefined);
}

const textsOf = (sent: readonly SentRow[]) =>
  sent.flatMap((row, i) =>
    "sameAs" in row
      ? []
      : [
          ["about", row.about],
          ["why", row.why ?? ""],
          ...(row.proof
            ? textsOfProof(row.proof).map(([name, text]) => [
                "proof." + name,
                text,
              ])
            : []),
        ].map(([name, text]) => ({ at: `proof.${i}.${name}`, text })),
  );

type Facts = {
  ci: ListFacts["ci"];
  commit: string;
  files: string[];
  titles: HiddenTitle[];
};

// What the tools say about a list that a Chief of Staff sent. Undefined when Ducky cannot read
// the titles that no text can have.
export async function factsOf(
  ducky: Context,
  run: Run,
  commit: string,
  sent: readonly SentRow[] = [],
): Promise<Facts | undefined> {
  const project = ducky.projects.list().find((p) => p.id === run.projectId);
  const hasCI = sent.some((r) => "proof" in r && r.proof?.kind === "ci");
  const [pull, titles, files] = await Promise.all([
    hasCI ? pullOf(ducky, run) : undefined,
    sent.length && project
      ? titlesFor(ducky, project).catch(() => undefined)
      : [],
    sent.length && project
      ? filesAt(
          ...([
            ducky,
            rooted(ducky.projects, project, run.id),
            commit,
          ] as const),
          pathsIn(textsOf(sent).map((t) => t.text)),
        )
      : [],
  ]);
  if (!titles) return;
  // The merge reads CI again.
  const isUnread = !pull || pull.ci === "unknown";
  return {
    ...{ commit, files, titles },
    ci: !run.pull ? "none" : isUnread ? "unread" : pull.checks,
  };
}

// Why Ducky does not take this list.
export const problemsInList = (
  sent: readonly SentRow[],
  list: KnownList,
  { ci, commit, files, titles }: Facts,
): Problem[] => [
  ...problemsOfList(sent, { ci, commit, fixed: list.fixed, list }),
  ...textsOf(sent).flatMap(({ at, text }) => {
    const leak = leakOf(text, files, titles);
    return leak ? [{ at, problem: `It has ${leak}. Leave that out.` }] : [];
  }),
];

export const saveList = (
  { local }: Pick<Stores, "local">,
  { requestId, runId }: CheckKey,
  given: { commit: string; sent: readonly SentRow[]; list: KnownList },
) => {
  const { commit, list, sent } = given;
  local.saveProof({
    ...{ runId, requestId, commit },
    // A report from after it has lines of this list.
    at: laterThan(list.last?.at, ...list.reports.map((r) => r.at)),
    rows: keptRows(sent, list, list.fixed),
  });
};

// Whether an answer has the list that Ducky keeps, whatever its words. Ducky can have kept its
// own, and the lines that were removed before.
export function isSameList(
  { rows }: CheckProof,
  sent: readonly SentRow[] = [],
) {
  const bare = ({ about: _, ...row }: CheckProof["rows"][number]) => row;
  return (
    rows.every(
      (row) => "sameAs" in row || sent.some((s) => s.number === row.number),
    ) &&
    sent.every((row) => {
      const known = rows.find((r) => r.number === row.number);
      return known && isDeepStrictEqual(bare(known), bare(row));
    })
  );
}

// The numbers of the list for the page. Absent until a bot ended or a final check gave a list.
// Work without a task has its criteria once it has a check.
export function countsOf(
  run: Run,
  reports: ReportHead[],
  last: CheckProof | undefined,
  hasReports: boolean,
): ProofCounts | undefined {
  const fixed = fixedCriteria(run);
  return hasReports || last || (fixed.length && run.checks?.length)
    ? {
        ...countRows(proofRows({ reports, last, fixed }).rows),
        commit: last?.commit,
      }
    : undefined;
}
