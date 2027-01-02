// What a project learned, and what waits for the owner there, with the command that decides.
// Only the page starts the work of an accepted rule or cleanup.
import { botsOf } from "../../shared/bots.ts";
import { shownBugTests } from "../../shared/schema/bug-tests.ts";
import { compassView } from "../../shared/schema/compass.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  type SetupAnswer,
  type SetupSection,
} from "../../shared/schema/setup.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { type Context } from "../context.ts";
import { errorIn } from "../route.ts";
import { compassTitle } from "../../shared/state/compass.ts";

const decide = (id: string) => `ducky approve ${id}, or ducky refuse ${id}`;

const word = (text: string) => JSON.stringify(text);

const files = {
  principles: "Principles",
  goals: "Goals",
} as const;

async function compassSections(
  ducky: Context,
  { id }: DuckyProject,
): Promise<SetupSection[]> {
  const answer = await ducky.compassEngine.view(id);
  if (answer.status !== 200)
    return [{ title: compassTitle, note: errorIn(answer), rows: [] }];
  const view = compassView.parse(answer.body);
  const kinds = ["principles", "goals"] as const;
  const waits = view.proposal?.state.kind === "proposed" && view.proposal;
  return [
    ...kinds.map((kind): SetupSection => {
      const { lines, path, state } = view.files[kind];
      return {
        title: files[kind],
        ...(state !== "ready" && { note: `The file ${path} is ${state}.` }),
        rows: lines.map(({ fields, name }) => ({
          ...{ key: name, name },
          value: Object.entries(fields).map(([k, v]) => `${k}: ${v}`),
        })),
      };
    }),
    {
      title: "Proposed principles and goals",
      rows: waits
        ? [
            ...kinds
              .flatMap((kind) => waits[kind])
              .filter((l) => l.change !== "kept" && !l.answer)
              .map(({ change, id, name }) => ({
                ...{ key: id, name, value: change },
                change: `ducky do compass-decide ${id} <answer>`,
              })),
            ...waits.questions
              .filter((q) => !q.answer)
              .map(({ id, options, situation }) => ({
                ...{ key: id, name: situation, value: options },
                change: `ducky do compass-answer ${id} ${word(options[0])}`,
              })),
          ]
        : [],
    },
  ];
}

// Only once a test ran here, because the list of known bugs can be long.
async function testSections(
  ducky: Context,
  { id, sourceId }: DuckyProject,
): Promise<SetupSection[]> {
  const tested = new Set(ducky.bugTests.of(id).map((t) => t.botId));
  const bots = botsOf(ducky.bots.list(), sourceId).filter((b) =>
    tested.has(b.id),
  );
  const read = await Promise.all(
    bots.map(async (bot) => ({
      ...{ bot, answer: await ducky.bugTestEngine.show(id, bot.id) },
    })),
  );
  const failed = read.find(({ answer }) => answer.status !== 200);
  if (failed)
    return [{ title: "Bug tests", note: errorIn(failed.answer), rows: [] }];
  const all = read.map(({ answer, bot }) => ({
    ...{ bot, shown: shownBugTests.parse(answer.body) },
  }));
  const each = all.flatMap(({ bot, shown }) =>
    shown.tests.map((test) => ({ bot, test })),
  );
  return [
    {
      title: "Bug tests",
      rows: each.map(({ bot, test }) => {
        const { compared, dropped, pulls, result, state, versions } = test;
        const names =
          versions.length > 1 ? ["Before", "With the change"] : ["This bot"];
        const decides = versions.length > 1 && !dropped;
        return {
          ...{ key: test.id, name: bot.name },
          value: [
            state.kind === "running"
              ? `Runs: ${compared} of ${counted(pulls, "pull request")} compared`
              : state.kind === "stopped"
                ? "Stopped: " + state.reason
                : "Finished",
            ...(compared > result.leftOut.length
              ? result.versions.map(
                  (v, i) =>
                    `${names[i]}: ${v.found} of ${counted(result.bugs, "known bug")}, ${counted(v.others, "other finding")}`,
                )
              : []),
            ...(result.clear === false ? ["No clear difference"] : []),
            ...(dropped ? ["You dropped this change"] : []),
          ],
          ...(state.kind === "running"
            ? { change: "ducky do bug-test-stop" }
            : decides && { change: `ducky do bug-test-drop ${test.id}` }),
        };
      }),
    },
    {
      title: "Other findings of the bug tests",
      rows: each.flatMap(({ test }) =>
        test.result.others.map(({ label, marked, pull, text }) => ({
          ...{ key: label, name: text ?? "Its text was removed" },
          value: [`#${pull}`, ...(marked ? ["a real bug"] : [])],
          change: `ducky do bug-test-mark ${label} ${marked ? "off" : "on"}`,
        })),
      ),
    },
    {
      title: "Known bugs",
      rows: (all[0]?.shown.bugs ?? []).map((b) => ({
        ...{ key: b.findings[0], name: `#${b.pull}` },
        value: b.takenOut
          ? "taken out"
          : b.usable
            ? "in the next tests"
            : (b.reason ?? "not usable"),
        change: `ducky do bug-test-bug ${b.findings[0]} ${b.takenOut ? "on" : "off"}`,
      })),
    },
  ];
}

export async function readLearned(
  ducky: Context,
  project: DuckyProject,
): Promise<SetupAnswer> {
  const { gardenEngine, lessonEngine } = ducky;
  const only = [project];
  const lessons = lessonEngine.shown(only);
  const rules = lessonEngine.rulesOf(project.id);
  const merged = new Set(rules.map((r) => r.id));
  const sections: SetupSection[] = [
    {
      title: "Rules",
      rows: rules.map((r) => ({
        ...{ key: r.id, name: r.text, value: [r.state, r.file] },
      })),
    },
    {
      title: "Proposed rules",
      rows: (lessons?.list ?? [])
        .filter((l) => l.state.kind === "proposed")
        .flatMap((l) => l.rules)
        .filter((r) => !r.answer)
        .map(({ file, id, text, type }) => ({
          ...{ key: id, name: text, value: [type, file] },
          change: decide(id),
        })),
    },
    {
      title: "Accepted rules",
      rows: (lessons?.list ?? []).flatMap(({ rules, state }) =>
        rules
          .filter((r) => r.answer === "accepted" && !merged.has(r.id))
          .map(({ file, id, text, type }) => ({
            ...{ key: id, name: text },
            value: [
              ...[type, file],
              state.kind === "applied"
                ? "an agent got it to write"
                : "not written yet",
            ],
          })),
      ),
    },
    {
      title: "Lessons for the team",
      rows: (lessons?.team ?? [])
        .filter((l) => l.projectIds.includes(project.id))
        .map(({ id, name }) => ({
          ...{ key: id, name: "Lesson for " + name, value: "waits for you" },
          change: decide(id),
        })),
    },
    {
      title: "Cleanups",
      rows: (gardenEngine.shown(only)?.cleanups ?? [])
        .filter((c) => c.state.kind === "proposed" && !c.refused)
        .map(({ id, title }) => ({
          ...{ key: id, name: title, value: "proposed" },
          change: `ducky do garden-refuse ${id}`,
        })),
    },
    ...(await compassSections(ducky, project)),
    ...(await testSections(ducky, project)),
  ];
  const shown = sections.filter(({ note, rows }) => note || rows.length);
  return {
    title: `What ${project.name} learned`,
    sections: shown.length
      ? shown
      : [{ note: "Nothing was learned here yet.", rows: [] }],
  };
}
