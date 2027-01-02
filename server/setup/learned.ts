// What a project learned, and what waits for the owner there, with the command that decides.
// Only the page starts the work of an accepted rule or cleanup.
import { compassView } from "../../shared/schema/compass.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  type SetupAnswer,
  type SetupSection,
} from "../../shared/schema/setup.ts";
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

export async function readLearned(
  ducky: Context,
  project: DuckyProject,
): Promise<SetupAnswer> {
  const { gardenEngine, lessonEngine } = ducky;
  const only = [project];
  const lessons = lessonEngine.shown(only);
  const sections: SetupSection[] = [
    {
      title: "Rules",
      rows: lessonEngine.rulesOf(project.id).map((r) => ({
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
  ];
  const shown = sections.filter(({ note, rows }) => note || rows.length);
  return {
    title: `What ${project.name} learned`,
    sections: shown.length
      ? shown
      : [{ note: "Nothing was learned here yet.", rows: [] }],
  };
}
