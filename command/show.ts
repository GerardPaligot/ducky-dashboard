// `ducky show`: what the page reads beside its lists. Each one is a read of the page, and with
// --json its answer as it came.
import { z } from "zod";
import { agentAnswer } from "../shared/schema/answers.ts";
import { filePatch } from "../shared/schema/changes.ts";
import { type Given } from "./arguments.ts";
import { clean } from "./clean.ts";
import { type Command, type Own } from "./commands.ts";
import { outline } from "./outline.ts";
import { findProject, taskIn } from "./project.ts";
import { Failed, type Service } from "./service.ts";

const wrong = (sentence: string) => new Failed(2, sentence);

// Everything else of an answer stays, so that a newer Ducky can add some.
const anything = z.unknown();

const lines = (text: string) => text.split(/\r?\n/).map(clean).join("\n");

type Asked = {
  // What the owner wrote after the name.
  values: string[];
  service: Service;
  project(): Promise<string>;
  // The ID of a task, from its number in the project or as it is.
  task(wanted: string): Promise<string>;
};

// What to print, as text and as JSON.
type Shown = { text: string; raw: string };

type Row = {
  name: string;
  // "task?" can be left out.
  values: string[];
  about: string;
  show(asked: Asked): Promise<Shown>;
};

const asText = (value: unknown) => {
  const all = outline(value);
  return all.length ? all.join("\n") : "There is nothing to show.";
};

async function read(
  service: Service,
  path: string,
  write: (value: unknown) => string = asText,
): Promise<Shown> {
  const { raw, value } = await service.readWhole(path, anything);
  return { raw, text: write(value) };
}

const query = (values: Record<string, string>) =>
  "?" + String(new URLSearchParams(values));

const encoded = encodeURIComponent;

// The page knows these by an ID that no list of the command shows.
const known = z.object({
  bots: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  completions: z
    .array(z.object({ id: z.string(), taskId: z.string().optional() }))
    .optional(),
});

const overview = async (service: Service) =>
  (await service.read("/api/snapshot", known)).value;

const works = z.object({ runs: z.array(z.object({ id: z.string() })) });

// The last workflow of a task, which comes first, or the one with this ID.
async function workOf({ service, task, values: [wanted] }: Asked) {
  const of = await task(wanted);
  const { runs } = await service.readOwn("/api/history" + query({ of }), works);
  const [last] = runs;
  if (!last) throw new Failed(1, "Ducky knows no workflow of this task.");
  return last.id;
}

// Those that nobody was asked to correct.
const toRead = z.object({
  findings: z.array(
    z.object({
      toRead: z.boolean().optional(),
      askedAt: z.string().optional(),
      answer: z.unknown(),
    }),
  ),
});

function findingsText(value: unknown) {
  const { data } = toRead.safeParse(value);
  const count = (data?.findings ?? []).filter(
    (f) => f.toRead && !f.askedAt && !f.answer,
  ).length;
  return [
    ...(count ? [`Improvements that wait for you: ${count}`] : []),
    asText(value),
  ].join("\n");
}

const rows: Row[] = [
  {
    ...{ name: "costs", values: ["task?"] },
    about: "What the agents of the project used, or those of one task.",
    async show({ project, service, task, values: [wanted] }) {
      const id = await project();
      return wanted === undefined
        ? read(service, "/api/costs/project" + query({ project: id }))
        : read(
            service,
            "/api/costs/task" +
              query({ project: id, task: await task(wanted) }),
          );
    },
  },
  {
    ...{ name: "history", values: ["work"] },
    about: "The workflows, designs and launches of a task, or of one ID.",
    show: async ({ service, task, values: [work] }) =>
      read(service, "/api/history" + query({ of: await task(work) })),
  },
  {
    ...{ name: "results", values: [] },
    about: "What each bot brought in the project.",
    show: async ({ project, service }) =>
      read(service, "/api/results" + query({ project: await project() })),
  },
  {
    ...{ name: "suspects", values: ["pull"] },
    about: "The pull requests that last changed the lines of this one.",
    show: async ({ project, service, values: [pull] }) =>
      read(
        service,
        "/api/results/suspects" +
          query({ project: await project(), pull: pull.replace("#", "") }),
      ),
  },
  {
    ...{ name: "result", values: ["task"] },
    about: "The result of a task that needed no pull request.",
    async show({ service, task, values: [wanted] }) {
      const taskId = await task(wanted);
      const { completions = [] } = await overview(service);
      const found = completions.findLast((c) => c.taskId === taskId);
      return read(
        service,
        "/api/completions" + query({ id: found?.id ?? wanted }),
      );
    },
  },
  {
    ...{ name: "events", values: [] },
    about: "What your scripts said about the project.",
    show: async ({ project, service }) =>
      read(service, "/api/events" + query({ project: await project() })),
  },
  {
    ...{ name: "refusals", values: [] },
    about: "The commands that Ducky refused to a bot.",
    show: async ({ project, service }) =>
      read(service, "/api/refusals" + query({ project: await project() })),
  },
  {
    ...{ name: "corrections", values: [] },
    about: "What you wrote to correct a bot.",
    show: async ({ project, service }) =>
      read(
        service,
        "/api/lessons/corrections" + query({ project: await project() }),
      ),
  },
  {
    ...{ name: "own", values: ["bot"] },
    about: "What a bot with a job of yours started.",
    async show({ service, values: [wanted] }) {
      const { bots = [] } = await overview(service);
      const is = (one: string) => one.toLowerCase() === wanted.toLowerCase();
      const found = bots.filter((b) => is(b.id) || is(b.name));
      if (found.length !== 1)
        throw new Failed(
          1,
          found.length
            ? `Several bots have this name, so give the ID: ${found.map((b) => b.id).join(", ")}.`
            : "Ducky has no bot with this name.",
        );
      return read(service, "/api/own-bots" + query({ bot: found[0].id }));
    },
  },
  {
    ...{ name: "trial", values: ["id"] },
    about: "What the Chief of Staff answered to a sentence that you tried.",
    show: ({ service, values: [id] }) =>
      read(service, "/api/own-bots/try" + query({ id })),
  },
  {
    ...{ name: "skills", values: [] },
    about: "The skills of the project that a bot can use.",
    show: async ({ project, service }) =>
      read(
        service,
        "/api/own-bots/skills" + query({ project: await project() }),
      ),
  },
  {
    ...{ name: "findings", values: ["task"] },
    about: "The reviews of a task in Ducky, with the improvements to read.",
    show: async (asked) =>
      read(
        asked.service,
        `/api/workflows/${encoded(await workOf(asked))}/findings`,
        findingsText,
      ),
  },
  {
    ...{ name: "merged", values: [] },
    about: "The files of the last merged pull requests.",
    show: async ({ project, service }) =>
      read(service, `/api/projects/${encoded(await project())}/merged`),
  },
  {
    ...{ name: "image", values: ["id"] },
    about: "The type and the size of an image. With --json, the image too.",
    async show({ service, values: [id] }) {
      const { bytes, type } = await service.picture(
        `/api/screenshots/${encoded(id)}`,
      );
      return {
        text: `${clean(type)}, ${bytes.length} bytes, ID ${clean(id)}`,
        raw: JSON.stringify({ id, type, data: bytes.toString("base64") }),
      };
    },
  },
  {
    ...{ name: "worktrees", values: [] },
    about: "The worktrees of this computer, their sizes and the last cleanup.",
    async show({ service }) {
      const [check, sizes, run] = await Promise.all([
        read(service, "/api/worktrees/check"),
        read(service, "/api/worktrees/sizes?all"),
        read(service, "/api/worktrees/run"),
      ]);
      const raw = `{"check":${check.raw},"sizes":${sizes.raw},"run":${run.raw}}`;
      return { raw, text: asText(JSON.parse(raw)) };
    },
  },
  {
    ...{ name: "lists", values: ["service", "words?"] },
    about: "The task lists of a service that you can add to a project.",
    show: ({ service, values: [tracker, words] }) =>
      read(
        service,
        "/api/task-lists" + query({ tracker, ...(words && { q: words }) }),
      ),
  },
  {
    ...{ name: "answer", values: ["agent"] },
    about: "What an agent last wrote to you.",
    show: ({ service, values: [id] }) =>
      read(service, "/api/answer" + query({ id }), (value) => {
        const { text, whole, working } = agentAnswer.parse(value);
        return [
          text ? lines(text) : "This agent wrote nothing.",
          ...(text && !whole ? ["Its tool left a part out."] : []),
          ...(working ? ["It still works."] : []),
        ].join("\n");
      }),
  },
  {
    ...{ name: "changes", values: ["agent", "file?"] },
    about: "The files that an agent changed, or what changed in one.",
    show: ({ service, values: [id, file] }) =>
      read(
        service,
        "/api/changes" + query({ id, ...(file !== undefined && { file }) }),
        file === undefined
          ? undefined
          : (value) => {
              const { cut, patch } = filePatch.parse(value);
              return lines(patch) + (cut ? "\nDucky left the rest out." : "");
            },
      ),
  },
];

const usageOf = ({ name, values }: Row) =>
  ["ducky show", name, ...values.map(valueText)].join(" ");

const valueText = (value: string) =>
  value.endsWith("?") ? `[${value.slice(0, -1)}]` : `<${value}>`;

const list = (json?: true) =>
  json
    ? JSON.stringify({
        shows: rows.map(({ about, name, values }) => ({ name, values, about })),
      })
    : rows.map((row) => `${usageOf(row)}\n    ${row.about}`).join("\n");

function asked(given: Given, tools: Own, values: string[]): Asked {
  const service = tools.service();
  const place = () => findProject(service, given, tools);
  return {
    ...{ service, values },
    project: async () => (await place()).id,
    task: async (wanted) =>
      /^#?\d+$/.test(wanted) ? taskIn(service, await place(), wanted) : wanted,
  };
}

export const shownNames = rows.map((row) => row.name);

export const showCommand: Command = {
  name: "show",
  usage: "ducky show [what] [value] [--project <name>] [--json]",
  about: "Shows more of what the page has. Alone, it lists what it can show.",
  example: "ducky show costs",
  answers:
    "A name and its value on each line. With --json, the answer of Ducky.",
  options: ["json", "project"],
  kind: "owner",
  async run(given, tools) {
    const [name, ...values] = given.values;
    if (!name) return list(given.json);
    const row = rows.find((r) => r.name === name);
    if (!row)
      throw wrong(
        "There is nothing with this name to show. ducky show lists them.",
      );
    const needed = row.values.filter((v) => !v.endsWith("?")).length;
    if (values.length < needed || values.length > row.values.length)
      throw wrong(`Use it like this: ${usageOf(row)}.`);
    const { raw, text } = await row.show(asked(given, tools, values));
    return given.json ? raw : text;
  },
};
