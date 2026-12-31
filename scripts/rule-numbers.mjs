// Says how many merged pull requests can count for each rule from the reviews:
// `node scripts/rule-numbers.mjs <database>`. For the owner. It reads a copy of the
// database, asks no service, and prints only numbers and fixed words: never a text, a
// name, a path or an ID.
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeOf, reviewsIn } from "../server/lessons-rules.ts";
import { createResults } from "../server/results.ts";
import { openStores } from "../server/storage/index.ts";
import {
  backIn,
  countedStates,
  enoughToTell,
  ruleStateOf,
  ruleStates,
  seenIn,
  stateOrder,
  together,
} from "../shared/learned-rules.ts";
import { acceptedIn } from "../shared/lessons.ts";
// The copy goes with this process, also after an error or a stop.
import { folder } from "../testing/folder.ts";

const counted = (count, name) => `${count} ${name}${count === 1 ? "" : "s"}`;

function copied(path) {
  const copy = join(folder("rule-numbers"), "copy.sqlite");
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.prepare("VACUUM INTO ?").run(copy);
  } finally {
    db.close();
  }
  return copy;
}

// In how many of `of` pull requests the mistake has to be for "Comes back".
function returnsFor(before, of) {
  const pulls = Array.from({ length: of }, (_, i) => i + 1);
  for (let count = backIn; count <= of; count++) {
    const comments = pulls.slice(0, count).map((pull) => ({ id: pull, pull }));
    if (ruleStateOf({ before, since: { pulls, comments } }) === "back")
      return count;
  }
}

// The merged rules of one project, and how many accepted ones have no merge that Ducky
// knows.
async function rulesOf(project, stores, resultEngine) {
  const { lessons, results, workflows } = stores;
  const all = lessons.of(project.id).reverse();
  const accepted = all.flatMap((lesson) =>
    acceptedIn(lesson).flatMap((rule) =>
      rule.type === "add" && lesson.state.launch ? [{ lesson, rule }] : [],
    ),
  );
  if (!accepted.length) return { rows: [], unknown: 0 };
  const shown = await resultEngine.show(project);
  const reviews = reviewsIn(shown, (id) => workflows.run(id));
  const merged = shown.pulls.filter((p) => p.state === "merged");
  // The first commit is not in the database. The start of the workflow takes its place, or
  // the one of a review without a workflow, so this is the most that can count.
  const startOf = new Map();
  for (const { pull, runId, startedAt } of shown.steps) {
    const at = (runId && workflows.run(runId)?.createdAt) ?? startedAt;
    if (pull && at && at > (startOf.get(pull) ?? "")) startOf.set(pull, at);
  }
  const saved = new Map(lessons.learnedOf(project.id).map((r) => [r.id, r]));
  const looks = Map.groupBy(lessons.looksOf(project.id), (l) => l.rule);
  const rows = accepted.flatMap(({ lesson, rule }) => {
    const row = saved.get(rule.id);
    const pull = workflows.run(lesson.state.launch)?.pull;
    const found = pull && results.pull(pull.url);
    const mergedAt =
      row?.mergedAt ?? (found?.state === "merged" ? found.mergedAt : undefined);
    if (!mergedAt) return [];
    const subjects = row?.subjects ?? reviews.ofComments(rule.comments);
    const before =
      row?.before ?? beforeOf(rule, lesson.id, subjects, all, reviews);
    const most = merged.filter(
      (p) =>
        reviews.covers(p.number, subjects) &&
        Date.parse(startOf.get(p.number)) > Date.parse(mergedAt),
    ).length;
    const own = looks.get(rule.id);
    const since = own && together(own);
    const state =
      row?.end || since
        ? ruleStateOf({
            ...{ before, end: row?.end },
            since: since ?? { pulls: [], comments: [] },
          })
        : undefined;
    return [{ before, most, since, state, subjects }];
  });
  return { rows, unknown: accepted.length - rows.length };
}

function lineOf({ before, most, since, state, subjects }, i) {
  const { count, of } = seenIn(before);
  const needed = returnsFor(before, most);
  return [
    `Rule ${i + 1}`,
    subjects.length
      ? `at most ${counted(most, "pull request")} can count since`
      : "no subject yet, so nothing can count before a look",
    of ? `${count} of ${of} before` : "no number from before",
    needed
      ? `${needed} returns in ${most} make it come back`
      : `too early below ${enoughToTell}`,
    since && `${seenIn(since).count} of ${seenIn(since).of} in the looks`,
    state ? ruleStates[state] : "no look yet",
  ]
    .filter(Boolean)
    .join("; ");
}

async function print(path) {
  const stores = openStores(copied(path));
  try {
    const engine = createResults({}, stores, {
      ofLaunches: () => Promise.resolve(new Map()),
    });
    const all = [];
    for (const project of stores.projects.list())
      all.push(await rulesOf(project, stores, engine));
    const rows = all.flatMap((a) => a.rows);
    const states = countedStates(rows.flatMap((r) => r.state ?? []));
    const unknown = all.reduce((sum, a) => sum + a.unknown, 0);
    return [
      ...rows.map(lineOf),
      counted(rows.length, "merged rule"),
      ...stateOrder.map((state) => `${ruleStates[state]}: ${states[state]}`),
      `No look yet: ${rows.filter((r) => !r.state).length}`,
      `Accepted, without a merge in the database: ${unknown}`,
    ];
  } finally {
    stores.close();
  }
}

const [path, ...more] = process.argv.slice(2);
if (!path || more.length) {
  console.error("Give one database: node scripts/rule-numbers.mjs <database>");
  process.exitCode = 1;
} else
  try {
    console.log((await print(path)).join("\n"));
  } catch (error) {
    // Its message can have a path or a text.
    console.error(
      `Ducky could not read this database: ${error?.code ?? "unknown error"}.`,
    );
    process.exitCode = 1;
  }
