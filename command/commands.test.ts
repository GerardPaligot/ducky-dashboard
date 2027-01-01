import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { studio } from "../server/designs.fixture.ts";
import { world, type World } from "../server/workflows.fixture.ts";
import { commands, run, type Tools } from "./commands.ts";
import { openService } from "./service.ts";
import { needsText } from "./text.ts";

// What a world needs for the commands.
type Around = Pick<
  World,
  "get" | "page" | "project" | "restart" | "root" | "services"
>;

function terminal(w: Pick<Around, "page" | "root">, more: Partial<Tools> = {}) {
  const opened: string[] = [];
  const tools: Tools = {
    service: (asking) =>
      openService({ DUCKY_ADDRESS: w.page().origin }, asking),
    signs: async () => ({ agents: [], unclear: false }),
    ...{ folder: w.root, git: async () => undefined },
    openLink: (url) => opened.push(url),
    input: async () => Buffer.from(""),
    ...more,
  };
  const ducky = async (...args: string[]) => {
    const answer = await run(args, tools);
    assert.equal(typeof answer, "string");
    return answer as string;
  };
  return { ducky, opened };
}

const api = async (w: World, path: string) =>
  (await fetch(w.page().origin + path)).json();
// The commands show what the page read before.
async function shown(w: Around) {
  // As the installed version keeps it.
  w.services.shared = true;
  await w.restart();
  assert.equal((await w.get("snapshot")).status, 200);
  assert.equal((await w.get(`projects/${w.project.id}`)).status, 200);
}
const encoded = (id: string) => encodeURIComponent(id);

test("Each reading command shows what Ducky answers, as text and as JSON", async (t) => {
  const w = await world(t);
  w.state.listed = true;
  const { taskId } = await w.launch();
  await shown(w);
  const { ducky } = terminal(w);
  const own = "?project=" + w.project.id;
  const without = ({ age: _, ...rest }: Record<string, unknown>) => rest;
  const same = async (args: string[], path: string) =>
    assert.deepEqual(
      without(JSON.parse(await ducky(...args, "--json"))),
      without(await api(w, path)),
      args.join(" "),
    );
  await same(["needs"], "/api/needs" + own);
  await same(["needs", "--all"], "/api/needs");
  await same(["tasks"], "/api/work" + own);
  await same(["task", "1"], `/api/work/${encoded(taskId!)}${own}`);
  await same(["task", taskId!], `/api/work/${encoded(taskId!)}`);
  const status = JSON.parse(await ducky("status", "--json"));
  assert.deepEqual(Object.keys(status), ["needs", "work"]);

  const work = await api(w, "/api/work" + own);
  const { state, title } = work.projects[0].tasks[0];
  assert.match(await ducky("status"), /^(Nothing needs you|Needs you: )/);
  assert.match(await ducky("needs"), /\nRead just now\./);
  const tasks = await ducky("tasks");
  assert.ok(tasks.includes(`${title}: ${state.label}`), tasks);
  assert.match(await ducky("task", "#1"), /\nState: [^]*\nSteps\n/);
});

test("open gives the link of the task, and event is saved in the project of the folder", async (t) => {
  const w = await world(t);
  w.state.listed = true;
  await shown(w);
  const { ducky, opened } = terminal(w, {
    input: async () => Buffer.from("from a file\n"),
  });
  const link = await ducky("open", "1");
  assert.deepEqual(opened, [link]);
  assert.ok(link.startsWith(w.page().origin + "/#"));
  assert.ok(link.includes(encodeURIComponent("example/app#1")), link);

  assert.match(
    await ducky("event", "deploy.failed", "--not an option"),
    /^Ducky saved the event in /,
  );
  await ducky("event", "--stdin", "ci");
  const { events } = await api(w, "/api/events?project=" + w.project.id);
  assert.deepEqual(
    events.map((e: { text: string }) => e.text),
    ["from a file\n", "--not an option"],
  );
  for (let i = 1; i < 20; i++) await ducky("event", "ci");
  assert.match(await ducky("event", "ci"), /it only counted this one/);
});

test("The project is the one of the folder, of its worktree or of its repository", async (t) => {
  const w = await world(t);
  const folder = "/trees/one";
  const asked: string[] = [];
  const service: Tools["service"] = (asking) => {
    const real = openService({ DUCKY_ADDRESS: w.page().origin }, asking);
    return {
      ...real,
      read: (path, schema) => (asked.push(path), real.read(path, schema)),
    };
  };
  const git =
    (answers: Record<string, string>): Tools["git"] =>
    async (word) =>
      answers[word];
  for (const more of [
    { folder: w.root + "/src" },
    { folder, git: git({ "rev-parse": w.root + "/.git" }) },
    {
      folder,
      git: git({ remote: "https://me:secret@github.com/example/app" }),
    },
  ])
    assert.match(
      await terminal(w, { ...more, service }).ducky("event", "ci"),
      /Ducky saved the event in \S+/,
    );
  // The login in the address of the repository stays here.
  assert.match(asked.at(-1)!, /remote=.*github\.com/);
  assert.doesNotMatch(asked.join(), /secret|me%3A/);
  const other = await w.addProject();
  const outside = terminal(w, { folder });
  await assert.rejects(outside.ducky("needs"), (error: Error) => {
    assert.match(error.message, /^This folder is in no project of Ducky/);
    // Two copies of a repository have the same name.
    for (const { id } of [w.project, other])
      assert.ok(error.message.includes(`in example/app, with the ID ${id}`));
    return true;
  });
  for (const { id } of [w.project, other])
    assert.match(
      await outside.ducky("event", "--project", id, "ci"),
      /Ducky saved/,
    );
  await assert.rejects(outside.ducky("needs", "--project", "Nowhere"), {
    message: /^Ducky has no project with this name/,
  });
});

test("Two projects in one folder ask for a choice", async (t) => {
  const w = await world(t);
  const service: Tools["service"] = () =>
    ({
      read: async () => ({
        value: {
          projects: ["App", "Site"].map((name) => ({
            ...{ id: name, here: true, name: name + " in example/app" },
          })),
        },
        raw: "",
      }),
    }) as unknown as ReturnType<Tools["service"]>;
  await assert.rejects(terminal(w, { service }).ducky("tasks"), {
    message:
      "This folder has several projects, so choose one with --project:\n  App in example/app\n  Site in example/app",
  });
});

test("What the command cannot do is refused with one sentence and nothing is sent", async (t) => {
  const w = await world(t);
  const service: Tools["service"] = () => assert.fail("asked Ducky");
  const { ducky } = terminal(w, { service });
  for (const [args, says] of [
    [["merge", "1"], /cannot do this yet, so use the page/],
    [["dance"], /There is no such command/],
    [["event"], /Give the type/],
    [["event", "ci", "one", "two"], /between quotes/],
    [["event", "--stdin", "ci", "text"], /not both/],
    [["needs", "now"], /takes no value/],
    [["needs", "--all", "--project", "App"], /not both/],
    [["needs", "--stdin"], /does not have one of these options/],
    [["task"], /Give the number/],
    [["pair", "all"], /Say what the other computer does/],
  ] as const)
    await assert.rejects(ducky(...args), { code: 2, message: says });
  const help = await ducky("help");
  for (const { about, example, name, usage } of commands)
    for (const part of [about, example, name, usage])
      assert.ok(help.includes(part), part);
});

test("What is missing twice is said once, and what is in no project is not counted", () => {
  const lost = { name: "GitHub", reason: "No answer." };
  const need = { title: "One", reason: "Read it", projects: [] };
  const base = { age: 120, complete: false, count: 0, items: [], outside: [] };
  assert.equal(
    needsText({ ...base, missing: [lost, lost] }),
    "Nothing needs you in what Ducky could read, which is not everything.\n\nRead 2 minutes ago.\nMissing: GitHub. No answer.",
  );
  const all = { ...base, complete: true, missing: [], outside: [need] };
  const outside = "\n\nNeeds you, in no project\n  One: Read it\n\nRead 2";
  assert.ok(needsText(all).startsWith("No project needs you." + outside));
  assert.ok(
    needsText({ ...all, count: 1, items: [need] }).startsWith(
      "Needs you: 1\n  One: Read it" + outside,
    ),
  );
});

test("A design that an agent writes is work that runs", async (t) => {
  const s = await studio(t);
  await s.start();
  await shown(s);
  const status = await terminal(s).ducky("status");
  assert.match(status, /Now in [^\n]+\n.*Writing the design/);
  assert.doesNotMatch(status, /Nothing runs/);
});

test("The status names the agent that is planned next, also when nothing runs", async (t) => {
  const w = await world(t);
  w.state.listed = true;
  await w.plan("earlier");
  await shown(w);
  const { ducky } = terminal(w);
  const status = await ducky("status");
  const [, planned] = /\nState: (.+ is planned)/.exec(
    await ducky("task", "1"),
  )!;
  assert.match(
    status,
    /Nothing runs in [^\n]+\n\nNext in [^\n]+\n  example\/app#1 /,
  );
  assert.ok(status.includes(planned), status);
});

test("Text of a task cannot change the terminal", async (t) => {
  const w = await world(t);
  w.state.listed = true;
  w.tasks[0].title = "Water\u001b[2J\u009b\u202ethe\nplants\u0007";
  await shown(w);
  const { ducky } = terminal(w);
  for (const command of [["tasks"], ["task", "1"]]) {
    const out = await ducky(...command);
    assert.match(out, /Water\[2Jthe plants/);
    assert.doesNotMatch(out.replaceAll("\n", ""), /[\p{Cc}\u202e]/u);
  }
});
