// The success criteria of a task and the proof of each one: the only place that makes the
// list, counts it, and says what Ducky does not take.
import { type PR } from "./schema/pulls.ts";
import { canPost, type ProfileId } from "./schema/profiles.ts";
import {
  mostLines,
  type CheckProof,
  type CriterionProof,
  type CriterionState,
  type OwnProof,
  type ProofCounts,
  type SentRow,
  type Told,
} from "./schema/proofs.ts";
import {
  type Criterion,
  type LocalReport,
  type ReportHead,
  type SentReport,
} from "./schema/reports.ts";

type Report = ReportHead & Pick<Partial<LocalReport>, "criteria">;

export type ListInput = {
  // All of a workflow, or only their heads.
  reports: Report[];
  // The last list of a final check.
  last?: CheckProof;
  // The criteria of work without a task, in their order. Empty for a task.
  fixed?: readonly string[];
};

type Who = { botId?: string; profile: ProfileId };

// One proof of a line, with the words of the bot that gave it.
export type LineProof = {
  // The report, and the number that it gave the criterion.
  from: string;
  of: number;
  // Absent once the texts are gone.
  about?: string;
  works: boolean;
  by: Who;
  commit: string;
  // The bot wrote code of this work, so nobody else checked it.
  alone: boolean;
  proof?: CriterionProof;
};

export type ProofRow = {
  // Its line in the list.
  number: number;
  about?: string;
  state: CriterionState;
  why?: string;
  proof?: CriterionProof | OwnProof;
  // Whether it has a proof, also once its texts are gone.
  hasProof?: boolean;
  from?: string;
  of?: number;
  by?: Who;
  commit?: string;
  alone?: boolean;
  // The newest first.
  proofs: LineProof[];
};

export type ProofList = {
  rows: ProofRow[];
  // The lines that a final check removed, with the line that has their proofs now.
  removed: { number: number; about?: string; sameAs: number }[];
};

type Removed = ProofList["removed"];

type StoredRow = CheckProof["rows"][number];

// The line that has the proofs of this one now.
function lineNow(number: number, removed: Removed) {
  let line = number;
  // A line can be removed after another one was removed for it.
  for (const _ of removed)
    line = removed.find((r) => r.number === line)?.sameAs ?? line;
  return line;
}

const removedIn = (last?: CheckProof): Removed =>
  (last?.rows ?? []).filter((row) => "sameAs" in row);

const order: CriterionState[] = ["does not work", "not checked", "works"];

// What a report says about each line. One from before the proofs has none.
const toldBy = ({ criteria = [], told }: Report): Told =>
  told ??
  criteria.map(({ number, state }) => ({
    ...{ number, line: number, state, proven: false },
  }));

const unproven = {
  met: "A bot says that it works, without a proof.",
  "not met": "A bot says that it does not work, without a proof.",
  "not checked": undefined,
};

// The list of the success criteria. A report counts for its lines, and a list of a final check
// takes the place of everything before it.
export function proofRows({ fixed = [], last, reports }: ListInput): ProofList {
  const removed = removedIn(last);
  let rows = new Map<number, ProofRow>(
    fixed.map((about, i) => [
      i + 1,
      { number: i + 1, about, state: "not checked", proofs: [] },
    ]),
  );
  const proofs = new Map<number, LineProof[]>();
  const proofIn = (id?: string, of?: number): LineProof | undefined =>
    [...proofs.values()].flat().find((p) => p.from === id && p.of === of);

  const takeReport = (report: Report) => {
    const { botId, commit, criteria, id: from, profile } = report;
    const by = { botId, profile };
    const alone = !canPost(profile);
    for (const { line, number: of, proven, state } of toldBy(report)) {
      const number = lineNow(line, removed);
      const known = rows.get(number);
      const { about, proof } = criteria?.find((c) => c.number === of) ?? {};
      const row = { number, about: known?.about ?? about, proofs: [] };
      if (proven && state !== "not checked") {
        const works = state === "met";
        const given = { from, of, by, commit, alone, proof };
        proofs.set(number, [
          { ...given, about, works },
          ...(proofs.get(number) ?? []),
        ]);
        const isSame = known?.commit === commit;
        if (isSame && alone && known.alone === false) continue;
        if (isSame && works && known.state === "does not work") continue;
        rows.set(number, {
          ...{ ...row, ...given, hasProof: true },
          state: works ? "works" : "does not work",
        });
      } else if (
        !known ||
        known.state === "not checked" ||
        // One that did not check it says nothing about a failure.
        (!known.hasProof && state !== "not checked") ||
        (state === "not met" && known.commit !== commit)
      )
        rows.set(number, {
          ...{ ...row, state: "not checked" },
          why:
            unproven[state] ??
            (known?.state === "not checked" ? known.why : undefined),
        });
    }
  };

  const takeList = ({ commit, rows: given }: CheckProof) => {
    const before = rows;
    rows = new Map(
      given
        .filter((row) => "state" in row)
        .map(({ from, number, of, proof, proven, state, why, about }) => {
          const source = proofIn(from, of);
          const own = state === "not checked" ? {} : { commit, alone: false };
          return [
            number,
            {
              ...{ number, state, why, from, of, proofs: [] },
              hasProof: !!(from || proof || proven),
              about: before.get(number)?.about ?? about,
              ...(source
                ? {
                    ...{ by: source.by, commit: source.commit },
                    ...{ alone: source.alone, proof: source.proof },
                  }
                : {
                    ...own,
                    ...(proof && { by: { profile: "final-checker" }, proof }),
                  }),
            } satisfies ProofRow,
          ];
        }),
    );
  };

  const steps = [
    ...reports.map((r) => ({ at: r.at, take: () => takeReport(r) })),
    ...(last ? [{ at: last.at, take: () => takeList(last) }] : []),
  ];
  for (const { take } of steps.sort(
    (a, b) => Date.parse(a.at) - Date.parse(b.at),
  ))
    take();
  return {
    rows: [...rows.values()]
      .map((row) => ({ ...row, proofs: proofs.get(row.number) ?? [] }))
      .sort(
        (a, b) =>
          order.indexOf(a.state) - order.indexOf(b.state) ||
          a.number - b.number,
      ),
    removed,
  };
}

export const countRows = (rows: Pick<ProofRow, "state">[]): ProofCounts => {
  const count = (state: CriterionState) =>
    rows.filter((r) => r.state === state).length;
  return {
    proven: count("works"),
    failed: count("does not work"),
    unchecked: count("not checked"),
  };
};

export function proofLabel({ failed, proven, unchecked }: ProofCounts) {
  const all = failed + proven + unchecked;
  if (!all) return "No proof yet";
  return [
    `${proven} of ${all} proven`,
    failed && `${failed} ${failed === 1 ? "does" : "do"} not work`,
    unchecked && `${unchecked} not checked`,
  ]
    .filter(Boolean)
    .join(" · ");
}

const wordsOf = (about = "") =>
  about.trim().toLowerCase().replace(/\s+/gu, " ");

// The line of each criterion of a new report. The same words are the same line, and never the
// same number alone, because two bots can count the points of a task in different ways.
export function linesFor(
  criteria: Pick<Criterion, "about" | "number">[],
  { removed, rows }: ProofList,
  fixed: readonly string[] = [],
): number[] {
  if (fixed.length) return criteria.map((c) => c.number);
  const known = [...rows, ...removed];
  const lines = criteria.map(({ about }) => {
    const same = known.find((l) => wordsOf(l.about) === wordsOf(about));
    return same && lineNow(same.number, removed);
  });
  const taken = new Set(known.map((l) => l.number));
  const own = criteria.filter((_, i) => lines[i] === undefined);
  const numbers = new Set([...taken, ...own.map((c) => c.number)]);
  return criteria.map(({ number }, i) => {
    const line = lines[i];
    if (line !== undefined) return line;
    if (!taken.has(number)) return number;
    let free = Math.max(...numbers) + 1;
    // An answer could not name a higher one.
    if (free > mostLines)
      for (free = 1; numbers.has(free) && free <= mostLines;) free++;
    if (free > mostLines) free = Math.max(...numbers) + 1;
    numbers.add(free);
    return free;
  });
}

export const toldOf = (
  criteria: Pick<Criterion, "number" | "proof" | "state">[],
  lines: number[],
): Told =>
  criteria.map(({ number, proof, state }, i) => ({
    ...{ number, line: lines[i], state },
    proven: !!proof && state !== "not checked",
  }));

// The list as Ducky keeps it. A line that it had keeps its words, whatever the answer says, so
// that no proof goes to other words. A line that was removed before stays removed.
export function keptRows(
  sent: readonly SentRow[],
  { removed, rows }: ProofList,
  fixed: readonly string[] = [],
): StoredRow[] {
  const known = [...rows, ...removed];
  const aboutOf = (number: number) =>
    fixed[number - 1] ?? known.find((l) => l.number === number)?.about;
  return [
    ...sent.map((row) =>
      "sameAs" in row
        ? { ...row, about: aboutOf(row.number) }
        : { ...row, about: aboutOf(row.number) ?? row.about },
    ),
    ...removed.filter((r) => !sent.some((s) => s.number === r.number)),
  ];
}

export type Problem = { at: string; problem: string };

// Every text of a proof, by its place. None of them can have a secret.
export const textsOfProof = (
  proof: CriterionProof | OwnProof,
): [string, string][] =>
  Object.entries(proof).flatMap(([name, value]): [string, string][] =>
    Array.isArray(value)
      ? value.map((text, i) => [`${name}.${i}`, text])
      : typeof value === "string" && name !== "kind" && name !== "way"
        ? [[name, value]]
        : [],
  );

const notFixed = (fixed: readonly string[]) =>
  `This work has only the criteria 1 to ${fixed.length}.`;

// What is wrong with the facts of one proof.
function problemsOfKind(
  proof: CriterionProof,
  goals: SentReport["goals"] = [],
): Problem[] {
  switch (proof.kind) {
    case "bug":
      return !proof.before === !proof.notSeenBefore
        ? [
            {
              at: "before",
              problem:
                "Give either `before`, what the same steps do on the base branch, or `notSeenBefore`, why it could not be seen there.",
            },
          ]
        : [];
    case "speed":
      return (["before", "after"] as const).flatMap((at) => {
        const { max, middle, min } = proof[at];
        return min <= middle && middle <= max
          ? []
          : [{ at, problem: "`middle` must be between `min` and `max`." }];
      });
    case "screen":
      return proof.images.length || proof.video
        ? []
        : [
            {
              at: "images",
              problem: "Name an image, or say that there is a video.",
            },
          ];
    case "goal":
      return goals.some(
        (g) => g.goal === proof.goal && g.before !== null && g.after !== null,
      )
        ? []
        : [
            {
              at: "goal",
              problem:
                "`goals` of this report has no such goal with both numbers.",
            },
          ];
    default:
      return [];
  }
}

// What is wrong with the criteria of a report, without what a text cannot have.
export const problemsOfProof = (
  { criteria = [], goals }: Pick<SentReport, "criteria" | "goals">,
  fixed: readonly string[] = [],
): Problem[] =>
  criteria.flatMap(({ about, number, proof, state }, i) => {
    const before = criteria.slice(0, i);
    const at = (name: string, problem: string) => ({
      ...{ at: `criteria.${i}.${name}`, problem },
    });
    return [
      ...(before.some((c) => c.number === number)
        ? [at("number", "Another criterion has this number.")]
        : []),
      ...(before.some((c) => wordsOf(c.about) === wordsOf(about))
        ? [at("about", "Another criterion has the same words.")]
        : []),
      ...(fixed.length && number > fixed.length
        ? [at("number", notFixed(fixed))]
        : []),
      ...(proof && state === "not checked"
        ? [at("proof", "A criterion that is not checked has no proof.")]
        : []),
      ...(proof
        ? problemsOfKind(proof, goals).map((p) => ({
            ...{ at: `criteria.${i}.proof.${p.at}`, problem: p.problem },
          }))
        : []),
    ];
  });

export type ListFacts = {
  // The list as Ducky has it.
  list: ProofList;
  fixed?: readonly string[];
  // The commit of the check.
  commit: string;
  // The checks of CI. "none" for work without CI, and "unread" without an answer.
  ci: PR["checks"] | "none" | "unread";
};

// What is wrong with the list in an answer, without what a text cannot have.
export function problemsOfList(
  sent: readonly SentRow[],
  { ci, commit, fixed = [], list }: ListFacts,
): Problem[] {
  const proofs = list.rows.flatMap((r) => r.proofs);
  const kept = sent.filter((r) => !("sameAs" in r));
  const missing = list.rows.filter(
    ({ number }) => !sent.some((r) => r.number === number),
  );
  return [
    ...missing.map(({ number }) => ({
      ...{ at: "proof", problem: `Criterion ${number} has no row.` },
    })),
    ...sent.flatMap((row, i): Problem[] => {
      const at = (name: string, problem: string) => ({
        ...{ at: `proof.${i}.${name}`, problem },
      });
      const { number } = row;
      const problems = [
        ...(sent.findIndex((r) => r.number === number) < i
          ? [at("number", "Another row has this number.")]
          : []),
        ...(fixed.length && number > fixed.length
          ? [at("number", notFixed(fixed))]
          : []),
      ];
      if ("sameAs" in row) {
        const line = list.rows.find((r) => r.number === number);
        const fails =
          line?.state === "does not work" ||
          line?.proofs.some((p) => !p.works && p.commit === commit);
        return [
          ...problems,
          ...(fixed.length
            ? [at("sameAs", "No criterion of this work can be removed.")]
            : []),
          ...(fails
            ? [
                at(
                  "sameAs",
                  "A proof says that this criterion does not work, so keep its row. If a newer proof of another line shows that it works, take that one with `from` and `of`.",
                ),
              ]
            : []),
          ...(row.sameAs === number ||
          !kept.some((r) => r.number === row.sameAs)
            ? [at("sameAs", "Give the number of another row that stays.")]
            : []),
        ];
      }
      const { from, of, proof, state, why } = row;
      const found = proofs.find((p) => p.from === from && p.of === of);
      const fails = list.rows
        .find((r) => r.number === number)
        ?.proofs.some((p) => !p.works && p.commit === commit);
      const isProvenNow = found?.works && found.commit === commit;
      // A failing one that it names has its own problem below.
      if (
        fails &&
        (state === "not checked" ||
          (state === "works" && !isProvenNow && found?.works !== false))
      )
        problems.push(
          at(
            "state",
            "A proof about this commit says that this criterion does not work, so its state is `does not work`. Only a proof about the same commit that says that it works can change that: take it with `from` and `of`.",
          ),
        );
      if (state === "not checked")
        return from || of || proof
          ? [
              ...problems,
              at("state", "A criterion that is not checked has no proof."),
            ]
          : problems;
      const checks = proof?.kind === "ci" ? ci : undefined;
      if (state === "works" && !from && !proof)
        problems.push(
          at(
            "proof",
            "Give `from` and `of`, or a `proof` of your own, or say that it is not checked.",
          ),
        );
      if (!from !== !of)
        problems.push(at(from ? "of" : "from", "Give both `from` and `of`."));
      else if (from && !found)
        problems.push(at("from", "No report has a proof with this number."));
      if (state === "works" && found && !found.works)
        problems.push(
          at("state", "This proof says that the criterion does not work."),
        );
      if (state === "works" && found && found.commit !== commit && !why)
        problems.push(
          at(
            "why",
            "This proof is about an older commit. Say why the later commits cannot change it.",
          ),
        );
      if (checks === "none") problems.push(at("proof", "This work has no CI."));
      else if (proof?.kind === "ci" && checks !== "unread") {
        const own = (checks ?? []).filter((c) => c.name === proof.check);
        if (!own.length || own.some((c) => c.status !== "passed"))
          problems.push(
            at(
              "proof.check",
              "This check did not pass in CI, or has no such name.",
            ),
          );
      }
      if (state === "does not work" && !why && (!found || found.works))
        problems.push(at("why", "Say why it does not work."));
      return problems;
    }),
  ];
}

// Why the work cannot be merged with this list. Its texts decide nothing.
export function whyNoMerge(rows?: readonly (SentRow | StoredRow)[]): Problem[] {
  if (!rows?.length)
    return [
      {
        at: "proof",
        problem: "Give `proof`, with one row for each success criterion.",
      },
    ];
  return rows.flatMap((row, i): Problem[] => {
    if ("sameAs" in row) return [];
    const { number, state, why } = row;
    if (state === "does not work")
      return [
        {
          at: `proof.${i}.state`,
          problem: `Criterion ${number} does not work, so the answer cannot be merge. Send the work back, or ask the owner for one of the reasons in \`because\`.`,
        },
      ];
    return state === "not checked" && !why
      ? [
          {
            at: `proof.${i}.why`,
            problem: `Criterion ${number} is not checked. Ask for its proof while \`canAsk\` is there, or say in \`why\` why nobody could check it.`,
          },
        ]
      : [];
  });
}

// The same for the list as it is now, when an answer sends none. What a bot says without a
// proof explains no hole. Before the first proof or list there is nothing to hold it to.
export function whyNoMergeNow({ rows }: ProofList, last?: CheckProof) {
  if (!last && !rows.some((r) => r.proofs.length)) return [];
  const claims: (string | undefined)[] = Object.values(unproven);
  return whyNoMerge(
    rows.map(({ number, state, why }) => ({
      ...{ number, about: "", state },
      why: claims.includes(why) ? undefined : why,
    })),
  );
}
