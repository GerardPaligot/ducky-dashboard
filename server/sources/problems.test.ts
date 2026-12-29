import "../../testing/setup.ts";
import "../fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { githubAnswer } from "../../services/github/github.fixture.ts";
import { hub } from "../../services/github/hub.fixture.ts";
import { sourcesOf } from "./sources.fixture.ts";
import { guard } from "./guard.ts";
import { createLimits } from "./limits.ts";
import { createFailureLog, explain } from "./problems.ts";
import { type Read } from "./run.ts";

const said = (stderr: string, more: object = {}) =>
  Object.assign(Error("secret command"), { stderr, code: 1, ...more });

const slow = () => said("", { code: null, killed: true, signal: "SIGTERM" });

const limit = "API rate limit already exceeded for user ID 1.";
const signedOut = "To get started with GitHub CLI, please run:  gh auth login";

// An answer that comes when the test says so.
function held<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

// One repository with one pull request, and a clock.
function world(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1, 10) });
  const state = {
    fails: undefined as (() => Error) | undefined,
    // When GitHub says that its limit ends, in seconds.
    reset: undefined as number | undefined,
  };
  const calls: string[] = [];
  const lines: string[] = [];
  const run: Read = async (command, args) => {
    if (args[0] === "projects")
      return { data: { gid: "7", name: "Board", workspace: { gid: "1" } } };
    if (args[0] === "users") return { data: { gid: "9" } };
    if (command !== "gh")
      return {
        data: args.includes("workspaces")
          ? [{ gid: "1", name: "example" }]
          : [
              {
                gid: "42",
                name: "Private task",
                assignee: { gid: "9" },
                projects: [{ gid: "7", name: "Board" }],
                permalink_url: "https://app.asana.com/0/7/42",
              },
            ],
      };
    calls.push(args.join(" "));
    if (args[1] === "rate_limit") {
      if (!state.reset) throw said("HTTP 502");
      const pool = { remaining: 0, reset: state.reset };
      return { resources: { graphql: pool, core: pool } };
    }
    if (state.fails) throw state.fails();
    // A repository without a commit.
    if (args.at(-1)!.includes("viewerPermission"))
      return {
        data: {
          viewer: { login: "owner" },
          repository: { viewerPermission: null, defaultBranchRef: null },
        },
      };
    if (args[1] === "user") return { login: "owner" };
    const pulls = [
      {
        number: 7,
        title: "Private title",
        url: "https://github.com/example/app/pull/7",
        headRefName: "topic",
        baseRefName: "main",
        isDraft: false,
        isCrossRepository: false,
        reviewDecision: "",
        reviewRequests: [],
        statusCheckRollup: [],
        body: "",
      },
    ];
    return args[0] === "pr" ? pulls : githubAnswer(args, { pulls });
  };
  const log = createFailureLog((line) => lines.push(line));
  const sources = sourcesOf(guard(run, log, createLimits()), log);
  const refresh = async () => {
    const read = () =>
      sources.readSources([], undefined, [
        {
          tasks: { tracker: "asana", kind: "project", id: "7" },
          repository: "example/app",
        },
      ]);
    await read();
    await sources.arrived();
    const { prs, tasks, errors } = await read();
    return { prs: prs.length, tasks: tasks.length, errors };
  };
  const pass = (seconds: number) => t.mock.timers.tick(seconds * 1000);
  return { state, calls, lines, refresh, pass, sources };
}

test("One slow command keeps the data and says nothing, and the next one works", async (t) => {
  const { state, lines, refresh, pass } = world(t);
  assert.deepEqual(await refresh(), { prs: 1, tasks: 1, errors: {} });
  pass(61);
  state.fails = slow;
  assert.deepEqual(await refresh(), { prs: 1, tasks: 1, errors: {} });
  state.fails = undefined;
  pass(15);
  assert.deepEqual(await refresh(), { prs: 1, tasks: 1, errors: {} });
  assert.match(
    lines[0],
    /^2026-01-01T10:01:01.000Z GitHub · too slow · 0.0 s\n$/,
  );
  assert.match(lines[1], /GitHub · works again · too slow for 15 s/);
  assert.equal(lines.length, 2);
});

test("A second failure says why and how old the data is, until the source answers", async (t) => {
  const { state, lines, refresh, pass } = world(t);
  await refresh();
  state.fails = slow;
  pass(120);
  await refresh();
  for (let i = 0; i < 5; i++) {
    pass(15);
    const { prs, tasks, errors } = await refresh();
    assert.deepEqual([prs, tasks], [1, 1]);
    assert.deepEqual(errors, {
      github: `GitHub did not answer in time. This data was read ${i ? 3 : 2} minutes ago.`,
    });
  }
  // The same failure is written once.
  assert.equal(lines.length, 1);
  state.fails = undefined;
  pass(15);
  assert.deepEqual((await refresh()).errors, {});
  assert.equal(lines.length, 2);
  assert.doesNotMatch(lines.join(""), /private|secret|example|owner|42/i);
});

test("A source that never answered is a problem at once", async (t) => {
  const { state, refresh } = world(t);
  state.fails = () => said(signedOut);
  assert.deepEqual(await refresh(), {
    prs: 0,
    tasks: 1,
    errors: { github: "GitHub needs you to sign in. Check gh auth status." },
  });
});

test("Ducky does not ask GitHub before its limit ends", async (t) => {
  const { state, calls, lines, refresh, pass } = world(t);
  await refresh();
  pass(61);
  state.fails = () => said(limit);
  state.reset = Date.now() / 1000 + 600;
  await refresh();
  // The time is asked for once.
  assert.equal(calls.filter((c) => c === "api rate_limit").length, 1);
  calls.length = 0;
  for (let i = 0; i < 9; i++) {
    pass(60);
    const { prs, errors } = await refresh();
    assert.equal(prs, 1);
    assert.match(
      errors.github!,
      /^The limit of GitHub is reached until \d\d:\d\d\. This data was read \d+ minutes ago\.$/,
    );
  }
  assert.deepEqual(calls, []);
  assert.equal(lines.length, 1);
  state.fails = undefined;
  pass(61);
  assert.deepEqual(await refresh(), { prs: 1, tasks: 1, errors: {} });
});

test("Without the end of the limit, Ducky waits longer each time", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  let asked = 0;
  const read = guard(
    async (_, args) => {
      if (args[1] !== "rate_limit") asked++;
      throw said(limit);
    },
    createFailureLog(() => {}),
    createLimits(),
  );
  const times: number[] = [];
  for (let second = 0; second < 1000; second += 10) {
    const before = asked;
    const error = await read("gh", ["pr", "list"]).catch((e: unknown) => e);
    assert.equal(explain("GitHub", error), "The limit of GitHub is reached.");
    if (asked > before) times.push(second);
    t.mock.timers.tick(10_000);
  }
  assert.deepEqual(times, [0, 60, 180, 420, 900]);
});

test("A branch that GitHub refuses twice keeps its pull requests and says so", async (t) => {
  const { state, pass, sources } = world(t);
  const late: string[] = [];
  const read = async () => {
    const ask = () =>
      sources.readBranchPRs("example/app", "topic", (error, readAt) =>
        late.push(explain("GitHub", error, { readAt })),
      );
    await ask();
    await sources.arrived();
    await setImmediate();
    late.length = 0;
    return ask();
  };
  const url = "https://github.com/example/app/pull/7";
  assert.deepEqual(await read(), [url]);
  state.fails = slow;
  pass(301);
  assert.deepEqual([await read(), late], [[url], []]);
  pass(11);
  assert.deepEqual(
    [await read(), late],
    [
      [url],
      ["GitHub did not answer in time. This data was read 5 minutes ago."],
    ],
  );
});

test("An answer from before a new limit does not end it", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  const calls: ReturnType<typeof held<unknown>>[] = [];
  const read = guard(
    async (_, args) => {
      if (args[1] === "rate_limit") throw said("HTTP 502");
      const call = held<unknown>();
      calls.push(call);
      return call.promise;
    },
    createFailureLog(() => {}),
    createLimits(),
  );
  // Two that ask the same at once would share one answer.
  let asked = 0;
  const list = () => read("gh", ["pr", "list", String(asked++)]);
  const first = list();
  calls[0].reject(said(limit));
  await assert.rejects(first);
  t.mock.timers.tick(61_000);
  const slow = list();
  const refused = list();
  calls[2].reject(said(limit));
  await assert.rejects(refused);
  calls[1].resolve([]);
  await slow;
  await assert.rejects(list());
  assert.equal(calls.length, 3);
});

test("Each failure has its real reason, and only access asks to check it", () => {
  const cases: [Parameters<typeof explain>[0], Error, string][] = [
    ["GitHub", slow(), "GitHub did not answer in time."],
    [
      "GitHub",
      said("HTTP 504: 504 Gateway Timeout"),
      "GitHub did not answer in time.",
    ],
    [
      "GitHub",
      said("unexpected end of JSON input"),
      "GitHub did not answer in time.",
    ],
    [
      "GitHub",
      said("error connecting to api.github.com"),
      "Ducky could not reach GitHub. The network does not answer.",
    ],
    [
      "Asana",
      said("", { code: "ENOENT" }),
      "The command asana-cli was not found. Install it with npm install --global @asana-api/cli.",
    ],
    ["GitHub", said("HTTP 502"), "GitHub answered with an error."],
    [
      "GitHub",
      said("HTTP 401: Bad credentials"),
      "GitHub needs you to sign in. Check gh auth status.",
    ],
    [
      "GitHub",
      said("HTTP 403: Resource not accessible"),
      "GitHub refused the access. Check gh auth status.",
    ],
  ];
  for (const [service, error, expected] of cases)
    assert.equal(explain(service, error), expected);
});

test("The next request comes at the end that GitHub gives, wherever it gives it", async (t) => {
  const second = 1000;
  const from = Date.UTC(2026, 0, 1, 10);
  const at = (seconds: number) => String(from / second + seconds);
  const primary = {
    "x-ratelimit-resource": "graphql",
    "x-ratelimit-limit": "5000",
    "x-ratelimit-remaining": "0",
  };
  const cases: [string, Record<string, string>, number | undefined, number][] =
    [
      // Another count can still have points.
      ["the refusal", { ...primary, "x-ratelimit-reset": at(900) }, 2400, 900],
      [
        "the refusal of the other interface",
        {
          ...{ ...primary, "x-ratelimit-resource": "core" },
          "x-ratelimit-reset": at(900),
        },
        ...([2400, 900] as const),
      ],
      ["the time to wait", { "retry-after": "120" }, 2400, 120],
      ["the hour of the account", {}, 2400, 2400],
      ["nothing", {}, undefined, 60],
    ];
  for (const [name, headers, reset, wait] of cases)
    await t.test(name, async (t) => {
      t.mock.timers.enable({ apis: ["Date"], now: from });
      let refuses = true;
      const asked: number[] = [];
      const read = guard(
        async (_, args, heard) => {
          if (args[1] === "rate_limit") {
            if (!reset) throw said("HTTP 502");
            const pool = { remaining: 9, reset: Number(at(reset)) };
            return { resources: { graphql: pool, core: pool } };
          }
          asked.push((Date.now() - from) / second);
          heard?.(new Map(Object.entries(headers)));
          if (refuses) throw said(limit);
          return {};
        },
        createFailureLog(() => {}),
        createLimits(),
      );
      const ask = () =>
        read("gh", [
          "api",
          headers["x-ratelimit-resource"] === "core"
            ? "repos/example/app"
            : "graphql",
        ]);
      await assert.rejects(ask());
      refuses = false;
      for (let i = 0; i < 3600 && asked.length < 2; i++) {
        t.mock.timers.tick(second);
        await ask().catch(() => {});
      }
      assert.ok(asked[1] >= wait && asked[1] <= wait + 60, String(asked[1]));
    });
});

test("A limit that comes back in the next hour is a new one", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1, 10) });
  const github = hub();
  github.add("example/app", 5, 10);
  const lines: string[] = [];
  const log = createFailureLog((line) => lines.push(line));
  const sources = sourcesOf(guard(github.run, log, createLimits()), log);
  const read = () =>
    sources.readProjectSources({ tracker: "github" }, "example/app");
  for (const hour of [1, 2]) {
    assert.deepEqual((await read()).errors, {}, "hour " + hour);
    t.mock.timers.tick(20 * 60_000);
    github.hour.left = 0;
    assert.match((await read()).errors.github!, /limit of GitHub is reached/);
    const asked = github.uses.length;
    t.mock.timers.tick(39 * 60_000);
    assert.match((await read()).errors.github!, /limit of GitHub is reached/);
    assert.equal(github.uses.length, asked);
    t.mock.timers.tick(61_000);
  }
  assert.deepEqual((await read()).errors, {});
  assert.equal(lines.filter((l) => /works again/.test(l)).length, 2);
});

test("Without a project of Asana, no Asana command runs and nothing is wrong", async () => {
  const github = hub();
  github.add("example/app", 1, 1);
  const commands: string[] = [];
  const sources = sourcesOf(async (command, args, heard) => {
    commands.push(command);
    return github.run(command, args, heard);
  });
  const read = () =>
    sources.readSources([], undefined, [
      { tasks: { tracker: "github" }, repository: "example/app" },
    ]);
  await read();
  await sources.arrived();
  assert.deepEqual((await read()).errors, {});
  assert.deepEqual([...new Set(commands)], ["gh"]);
});
