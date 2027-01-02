import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Outcome } from "../shared/schema/confirmations.ts";
import { run, type Tools } from "./commands.ts";
import { withCode } from "./confirm.ts";
import { Failed, Lost, Refused, type Service } from "./service.ts";

const project = { id: "one", name: "App", here: true };

const shown: Outcome = {
  ...{ state: "shown", code: "K7QM2XRD", until: "2026-01-01T00:15:00.000Z" },
  shown: {
    title: "Stops the workflow.",
    lines: ["Work: #42 \u001b[2JOne"],
    warnings: ["It was restored."],
    prompts: [{ name: "Author", text: "First\nSecond" }],
  },
};
const done: Outcome = {
  ...{ state: "done", says: "Stopped", ids: { task: "42" } },
};

// A Ducky that gives these answers in this order.
function ducky(
  answers: (Outcome | Error)[],
  more: Partial<Tools> = {},
  actions: object[] = [],
) {
  const sent: { path: string; body: unknown }[] = [];
  const opened: string[] = [];
  const said: string[] = [];
  const tasks: unknown[] = [];
  const service = {
    address: "http://127.0.0.1:1",
    read: async (path: string) => {
      if (path.startsWith("/api/here"))
        return { value: { projects: [project] }, raw: "" };
      const value = tasks.length > 1 ? tasks.shift() : tasks[0];
      if (value instanceof Error) throw value;
      return { value, raw: "" };
    },
    readOwn: async (path: string) => {
      if (!path.startsWith("/api/answer")) return { actions };
      const value = tasks.length > 1 ? tasks.shift() : tasks[0];
      if (value instanceof Error) throw value;
      return value;
    },
    change: async (path: string, body: unknown) => {
      sent.push({ path, body });
      const answer = answers.shift()!;
      if (answer instanceof Error) throw answer;
      return answer;
    },
  } as unknown as Service;
  const tools: Tools = {
    service: () => service,
    signs: async () => ({ agents: [], unclear: false }),
    ...{ folder: "/app", git: async () => undefined },
    ...{ terminal: false, pause: async () => {} },
    openLink: (url) => opened.push(url),
    say: (text) => void said.push(text),
    ask: async () => assert.fail("It asked"),
    input: async () => Buffer.from(""),
    ...more,
  };
  const act = async (...args: string[]) => {
    const answer = await run(args, tools);
    assert.ok(typeof answer === "object");
    return { code: answer.code, text: String(answer.body) };
  };
  return { act, opened, said, sent, tasks, tools };
}

test("Without a code, it shows what will happen and the command that does it", async () => {
  const d = ducky([{ ...shown, before: "Stopped" }]);
  assert.deepEqual(await d.act("stop", "42", "--project", "App"), {
    code: 0,
    text: "Stops the workflow.\nWork: #42 [2JOne\nWarning: It was restored.\nThe same command ran before: Stopped\nNothing was changed. To do it: ducky stop 42 --project App --confirm K7QM2XRD\n",
  });
  assert.deepEqual(d.sent, [
    {
      path: "/api/confirmations/propose",
      body: { action: "stop", projectId: "one", input: { task: "42" } },
    },
  ]);
});

test("The command to repeat has quotes for a shell, and one code", () => {
  for (const [words, line] of [
    [["stop", "42"], "stop 42 --confirm NEW"],
    [["stop", "#42"], "stop '#42' --confirm NEW"],
    [["stop", "--confirm", "OLD", "42"], "stop 42 --confirm NEW"],
    [["stop", "--confirm=OLD", "42"], "stop 42 --confirm NEW"],
    [["check", "42", "It's $(x)"], "check 42 'It'\\''s $(x)' --confirm NEW"],
    // An option after `--` would be a text.
    [["check", "--", "42", "--so"], "check --confirm NEW -- 42 --so"],
  ] as const)
    assert.equal(withCode([...words], "NEW"), "ducky " + line);
});

test("Each result has its exit code, and --json prints it as it came", async () => {
  const says = "It says so.";
  for (const [answer, code] of [
    [done, 0],
    [{ ...shown, state: "changed" }, 1],
    [{ state: "refused", says }, 1],
    [{ state: "unknown", says, ids: {} }, 3],
  ] as [Outcome, number][]) {
    const text = await ducky([answer]).act("stop", "42", "--confirm", "A");
    assert.equal(text.code, code, answer.state);
    const json = await ducky([answer]).act(
      ...(["stop", "42", "--confirm", "A", "--json"] as const),
    );
    assert.equal(json.code, code);
    assert.deepEqual(JSON.parse(json.text), answer);
  }
});

test("No answer after the request was sent is not known, and a refusal is known", async () => {
  const lost = ducky([new Lost(1, "Silent")]);
  const { code, text } = await lost.act("stop", "42", "--confirm", "A");
  assert.equal(code, 3);
  assert.match(text, /nobody knows yet if it worked/);
  // Nothing happens before the code, so a lost proposal is only a failure.
  await assert.rejects(ducky([new Lost(1, "Silent")]).act("stop", "42"), {
    code: 1,
  });
  await assert.rejects(
    ducky([new Refused(403, "Only you")]).act("stop", "42", "--confirm", "A"),
    { code: 1, message: "Only you" },
  );
});

test("What only a click can do opens the page, and only prints its link with --json", async () => {
  const page: Outcome = {
    ...{ state: "page", says: "Read its text.", link: "#projects/one" },
  };
  const link = "http://127.0.0.1:1/#projects/one";
  const open = ducky([page]);
  assert.deepEqual(await open.act("stop", "42"), {
    ...{ code: 1, text: `Read its text.\n${link}\n` },
  });
  assert.deepEqual(open.opened, [link]);
  const json = ducky([page]);
  const { code, text } = await json.act("stop", "42", "--json");
  assert.deepEqual([code, JSON.parse(text)], [1, { ...page, link }]);
  assert.deepEqual(json.opened, []);
});

test("In a terminal, only a yes does it", async () => {
  for (const [answer, happens] of [
    ["y", true],
    ["YES", true],
    ["n", false],
    ["", false],
    ["yesterday", false],
    [undefined, false],
  ] as const) {
    const d = ducky([shown, done], {
      ...{ terminal: true, ask: async () => answer },
    });
    const { code, text } = await d.act("stop", "42");
    assert.equal(code, 0);
    assert.equal(text, happens ? "Stopped\n" : "Nothing was changed.\n");
    assert.equal(d.sent.length, happens ? 2 : 1, String(answer));
  }
  // What changed meanwhile needs another yes.
  const answers = ["y", "n"];
  const d = ducky([shown, { ...shown, state: "changed", code: "NEW" }], {
    ...{ terminal: true, ask: async () => answers.shift() },
  });
  assert.equal((await d.act("stop", "42")).text, "Nothing was changed.\n");
  assert.match(d.said[1], /^Something changed/);
  // A script in a terminal reads JSON, so nothing asks.
  const script = ducky([shown], { terminal: true });
  assert.equal((await script.act("stop", "42", "--json")).code, 0);
});

test("The prompts are only printed when somebody asks for them", async () => {
  const text = async (...more: string[]) =>
    (await ducky([shown]).act("start", "42", ...more)).text;
  assert.doesNotMatch(await text(), /Prompt/);
  assert.match(await text("--prompts"), /Prompt: Author\nFirst\nSecond\n/);
});

const task = (label: string, more: object = {}) => ({
  ...{ id: "42", name: "#42", title: "One", needsYou: false, needs: [] },
  ...{ state: { kind: "run", label, tone: "running" }, ...more },
});

test("--wait ends when the work is over or needs the owner", async () => {
  const over = { state: { kind: "run", label: "Merged", tone: "passed" } };
  const asks = { needsYou: true, needs: [{ reason: "A question" }] };
  const silent = new Failed(1, "Silent");
  const unread = new Refused(409, "Ducky has not read anything yet.");
  for (const [looks, says, ends = 0] of [
    [[task("Works"), task("", over)], "The work ended: Merged"],
    [[task("Works"), task("Works", asks)], "Needs you: A question"],
    [[task("Works"), new Refused(404, "Gone")], "No list has this task"],
    // An answer from before the start says nothing about it.
    [[task("", { ...over, behind: true }), task("Works", asks)], "Needs you"],
    // Nothing reads the page of the project again, so it is right in the end.
    [[task("", { ...over, behind: true })], "The work ended: Merged"],
    // Ducky restarts, then it did not read anything yet.
    [[task("Works"), silent, unread, task("Works", asks)], "Needs you"],
    [[silent], "Nobody knows how the work ended. Silent", 3],
  ] as [unknown[], string, number?][]) {
    const args = ["resume", "42", "--confirm", "A", "--wait"];
    const d = ducky([done, done]);
    d.tasks.push(...looks);
    const { code, text } = await d.act(...args);
    assert.equal(code, ends);
    assert.ok(text.startsWith(says), text);
    assert.deepEqual(d.said, ["Stopped"]);

    d.tasks.splice(0, 9, ...looks);
    const json = await d.act(...args, "--json");
    const { ended, ...result } = JSON.parse(json.text);
    assert.deepEqual([json.code, result], [ends, done]);
    assert.ok(ended.startsWith(says), ended);
  }
});

test("--wait says before anything happens that there is no task to follow", async () => {
  const wait = ["approve", "a-plan", "--wait"];
  for (const terminal of [false, true]) {
    const d = ducky([shown], { terminal });
    await assert.rejects(d.act(...wait), { code: 2, message: /has none/ });
    assert.equal(d.sent.length, 1);
  }
  const d = ducky([{ ...shown, task: "42" }]);
  assert.equal((await d.act(...wait)).code, 0);
  // The code can come from a command without it, and the action is done then.
  const plan = ducky([{ ...done, ids: {} }]);
  const { code, text } = await plan.act(...wait, "--confirm", "A");
  assert.deepEqual([code, plan.said], [0, ["Stopped"]]);
  assert.match(text, /this work has none/);
});

test("A wrong command sends nothing", async () => {
  for (const args of [
    ["start"],
    ["start", "42", "--pull", "3"],
    ["start", "--pull", "three"],
    ["start", "--pull", "3", "--wait"],
    ["start", "42", "--merge", "nobody"],
    ["start", "42", "--bot", "One", "--bot", "Two"],
    ["stop"],
    ["stop", "42", "now"],
    ["check", "42", "two", "words"],
  ]) {
    const d = ducky([]);
    await assert.rejects(d.act(...args), { code: 2 }, args.join(" "));
    assert.deepEqual(d.sent, []);
  }
  const d = ducky([shown]);
  await d.act("start", "42", "--with", "One", "--with", "Two", "--refine");
  assert.deepEqual((d.sent[0].body as { input: unknown }).input, {
    ...{ task: "42", with: ["One", "Two"], refine: true },
  });
});

const rows = [
  {
    ...{ name: "tried", command: "do", about: "Says that you tried it." },
    ...{ values: ["task"], needsCode: true },
  },
  {
    ...{ name: "star", command: "do", about: "Puts the project first." },
    ...{ values: ["on"], needsCode: false },
  },
  {
    ...{ name: "stop", command: "stop", about: "Stops the work." },
    ...{ values: ["task"], needsCode: true },
  },
];

test("do alone lists the actions without a command of their own", async () => {
  const d = ducky([], {}, rows);
  const text = await run(["do"], d.tools);
  assert.equal(
    text,
    "ducky do tried <task>\n    Says that you tried it.\nducky do star <on>\n    Puts the project first. It needs no code.",
  );
  await assert.rejects(d.act("do", "other"), /ducky do lists them/);
  await assert.rejects(d.act("do", "stop", "42"), /ducky do lists them/);
  await assert.rejects(
    d.act("do", "tried", "42", "twice"),
    /quotes: ducky do tried <task>/,
  );
  assert.deepEqual(d.sent, []);
});

test("do asks for a code only when the action needs one, and JSON adds the other values", async () => {
  const input = async () => Buffer.from('{"why":"It works."}');
  const d = ducky([shown, done], { input }, rows);
  const asked = await d.act("do", "tried", "42", "--stdin");
  assert.match(asked.text, /ducky do tried 42 --stdin --confirm K7QM2XRD\n$/);
  assert.equal((await d.act("do", "star", "off")).text, "Stopped\n");
  const ask = { projectId: "one" };
  assert.deepEqual(d.sent, [
    {
      path: "/api/confirmations/propose",
      body: {
        ...{ ...ask, action: "tried" },
        input: { task: "42", why: "It works." },
      },
    },
    {
      path: "/api/actions",
      body: { ...ask, action: "star", input: { on: "off" } },
    },
  ]);
  const wrong = ducky([], { input: async () => Buffer.from("[1]") }, rows);
  await assert.rejects(wrong.act("do", "tried", "--stdin"), /JSON object/);
});

test("pause without a project is for every project, from any folder", async () => {
  const d = ducky([done, done]);
  await d.act("pause");
  await d.act("continue", "tasks");
  await assert.rejects(d.act("pause", "agents"), /tasks, code/);
  assert.deepEqual(
    d.sent.map(({ body }) => body),
    [
      { action: "pause", projectId: "one", input: {} },
      { action: "continue", projectId: "one", input: { service: "tasks" } },
    ],
  );
});

test("--wait follows the agent of a run, which has no task", async () => {
  const started: Outcome = {
    ...{ state: "done", says: "The agent started." },
    ids: { launch: "l", agent: "a" },
  };
  const d = ducky([started]);
  const working = { whole: true, working: true };
  d.tasks.push(working, new Refused(404, "Not yet"), working);
  d.tasks.push({ ...working, working: false });
  const { code, text } = await d.act("run", "Look", "--wait", "--confirm", "A");
  assert.deepEqual(d.said, ["The agent started."]);
  assert.equal(code, 0);
  assert.match(text, /^The agent stopped\. .*ducky show answer a\n$/);
});
