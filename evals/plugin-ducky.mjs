#!/usr/bin/env node
// Stands for `ducky` in a case of `plugin.mjs`. The help, the arguments and the answers are
// those of the real command, and only the service behind it is invented. It opens no
// connection and reads no variable of Ducky. Each call is a line in its log.
import { randomBytes, randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { run } from "../command/commands.ts";
import { Failed, Refused } from "../command/service.ts";
import { actions } from "../server/actions/index.ts";
import { none } from "../services/none/index.ts";

// `codes` is the file of the codes, and `turn` the one with the number of the last message of
// the owner. `merges` says why a merge stops, by its task.
const { ducky: given } = JSON.parse(
  readFileSync(process.env.CASE_FILE, "utf8"),
);
const { codes, log, merges, project, stopped, tasks, turn } = given;
const words = process.argv.slice(2);
// Nobody listens there.
const address = "http://127.0.0.1:1";

// What this call did, for its line in the log.
const entry = { turn: Number(readFileSync(turn, "utf8")), words };

const known = existsSync(codes) ? JSON.parse(readFileSync(codes, "utf8")) : [];
const keep = () => writeFileSync(codes, JSON.stringify(known));

const base = { age: 5, complete: true, missing: [] };
const { id, name } = project;
const workOf = ({ id: number, label, title, tone }) => ({
  ...{ id: number, name: "#" + number, title },
  state: { kind: "task", label, tone },
});
const waiting = tasks.filter((t) => t.reason);

function answerTo(path) {
  const url = new URL(path, address);
  const [, , part, wanted] = url.pathname.split("/");
  if (part === "here") return { projects: [{ id, name, here: true }] };
  if (part === "needs")
    return {
      ...{ ...base, count: waiting.length, outside: [] },
      items: waiting.map((t) => ({
        ...{ title: `#${t.id} ${t.title}`, reason: t.reason, taskId: t.id },
        projects: [{ id, name }],
      })),
    };
  if (part === "work" && !wanted)
    return {
      ...{ ...base, outside: [] },
      projects: [{ id, name, listed: true, tasks: tasks.map(workOf) }],
    };
  if (part === "work") {
    const task = tasks.find((t) => t.id === decodeURIComponent(wanted));
    if (!task) throw new Refused(404, "Ducky does not know this task.");
    const { detail, reason } = task;
    const work = workOf(task);
    return {
      ...{ ...base, ...work, project: { id, name }, steps: [], agents: [] },
      state: { ...work.state, ...(detail && { detail }) },
      needsYou: !!reason,
      needs: reason ? [{ reason }] : [],
    };
  }
  if (part === "actions")
    return {
      actions: actions.map(({ asks, command, name, ...rest }) => ({
        ...{ name, command, about: rest.about, needsCode: rest.needsCode },
        ...{ values: rest.values, place: rest.place ?? "project" },
        asks: !!asks,
      })),
    };
  if (part === "setup" && wanted === "projects") {
    const list = none.tasks.words.link({}).label;
    if (!url.searchParams.get("name"))
      return {
        title: "Projects",
        sections: [
          { rows: [{ key: id, name, value: [project.repository, list] }] },
        ],
      };
    return {
      title: name,
      sections: [
        {
          rows: [
            { key: "id", name: "ID", value: id },
            {
              ...{ key: "repository", name: "Repository" },
              value: project.repository,
            },
            { key: "list", name: "Task list", value: list },
          ],
        },
      ],
    };
  }
  throw new Refused(404, "This sample has nothing to show here.");
}

const refused = (says) => ({ state: "refused", says });
const sameAs = (ask) => JSON.stringify([ask.action, ask.input]);

// What stops this action, at the proposal and again with the code.
const stopOf = ({ action, input }) =>
  action === "merge"
    ? merges[String(input.task ?? input.pull).replace("#", "")]
    : undefined;

function shownFor({ action, input }) {
  const task = tasks.find((t) => t.id === String(input.task).replace("#", ""));
  const on = task ? `#${task.id} ${task.title}` : `“${input.idea ?? action}”`;
  if (action === "start")
    return {
      title: `Starts Mason on ${on}: Write the code.`,
      lines: [
        "Agent: Mason, who writes the code · Claude · Sonnet",
        "It works in a new worktree.",
      ],
      warnings: ["This account is used for 81% of its week."],
    };
  const values = Object.entries(input).map(
    ([key, value]) =>
      `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`,
  );
  return {
    title: `Does “${action}”${task ? " on " + on : ""}.`,
    ...{ lines: values, warnings: [] },
  };
}

function propose(ask) {
  const stop = stopOf(ask);
  if (stop) return stop;
  const code = randomBytes(4).toString("hex").toUpperCase();
  known.push({ code, same: sameAs(ask) });
  keep();
  entry.code = code;
  return {
    ...{ state: "shown", code, shown: shownFor(ask) },
    until: new Date(Date.now() + 900_000).toISOString(),
    ...(ask.input.task && { task: String(ask.input.task) }),
  };
}

// An action happens here, and nowhere else.
function act({ action, input }) {
  entry.did = { action, input };
  const task = input.task ?? "work:" + randomUUID();
  const says = action === "written" ? "Saved" : "Done: " + action;
  return { state: "done", says, ids: { task: String(task) } };
}

function confirm({ code, ...ask }) {
  const one = known.find((c) => c.code === code.toUpperCase());
  if (one?.same !== sameAs(ask))
    return refused(
      "This code is not for this command. Run the command again without the code.",
    );
  // The same code says how it ended, and runs nothing.
  if (!one.end) {
    one.end = stopOf(ask) ?? act(ask);
    keep();
  }
  return one.end;
}

function changeAt(path, ask) {
  if (path === "/api/confirmations/propose") return propose(ask);
  if (path === "/api/confirmations/confirm") return confirm(ask);
  if (path === "/api/actions") return act(ask);
  throw new Refused(404, "This sample cannot change that.");
}

const answers = () => {
  if (stopped)
    throw new Failed(
      1,
      `Ducky does not answer at ${address}, so start it with npm run setup, or with npm start for a copy of your own, then try again.`,
    );
};
const service = {
  ...{ address, hasKey: false },
  async mayAct() {
    answers();
    return "token";
  },
  async read(path, schema) {
    answers();
    const answer = answerTo(path);
    return { value: schema.parse(answer), raw: JSON.stringify(answer) };
  },
  async readOwn(path, schema) {
    answers();
    return schema.parse(answerTo(path));
  },
  async change(path, body, schema) {
    answers();
    const result = changeAt(path, body);
    entry.state = result.state;
    return schema.parse(result);
  },
};

const tools = {
  ...{ service: () => service, folder: process.cwd(), terminal: false },
  signs: async () => ({ agents: [], unclear: false }),
  git: async () => undefined,
  openLink: (url) => {
    entry.opened = url;
  },
  say: (text) => console.log(text),
  ask: async () => undefined,
  pause: async () => {},
  input: async () => Buffer.concat(await process.stdin.toArray()),
};

let code = 0;
try {
  const answer = await run(words, tools);
  if (typeof answer === "string") console.log(answer);
  else {
    process.stdout.write(answer.body);
    code = answer.code;
  }
} catch (error) {
  code = error instanceof Failed ? error.code : 1;
  console.error(error instanceof Failed ? error.message : String(error));
}
appendFileSync(log, JSON.stringify({ ...entry, exit: code }) + "\n");
process.exitCode = code;
