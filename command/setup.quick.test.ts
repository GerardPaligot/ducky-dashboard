import "../testing/setup.ts";
import assert from "node:assert/strict";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { folder } from "../testing/folder.ts";
import { type SetupAnswer } from "../shared/schema/setup.ts";
import { run, type Tools } from "./commands.ts";
import { type Service } from "./service.ts";

const answer: SetupAnswer = {
  title: "Settings of App",
  sections: [
    {
      title: "limits",
      rows: [
        {
          ...{ key: "limits.reviewers", name: "Reviewers", value: "4" },
          ...{ first: "6", allowed: { kind: "number", min: 1, max: 10 } },
        },
        { key: "1", name: "Text", value: "One.\n\u001b[2JTwo." },
        { key: "2", name: "List", value: [] },
      ],
    },
  ],
};

const row = (name: string, place: string, values: string[]) => ({
  ...{ name, command: name.split("-")[0], place, values, about: "It acts." },
  needsCode: name !== "set",
});

const actions = [
  row("set", "team", ["setting", "value..."]),
  row("project-add", "ducky", ["folder"]),
  row("project-clone", "project", ["computer", "folder?"]),
];

function terminal(
  projects: { id: string; name: string; here: boolean }[],
  once = {},
  known = actions,
) {
  const asked: string[] = [];
  const read = async (path: string) => {
    asked.push(decodeURIComponent(path).replace(/^(\/api\/here).*/, "$1"));
    if (path === "/api/actions") return { actions: known };
    return path.startsWith("/api/here")
      ? { value: { projects }, raw: "" }
      : answer;
  };
  const sent: unknown[] = [];
  const change = async (path: string, body: object) => {
    sent.push([path, body]);
    return { state: "done", says: "Limit: 6 → 4", ids: {}, ...once };
  };
  const service = () => ({ read, readOwn: read, change }) as unknown as Service;
  const tools = {
    ...{ service, folder: "/app", git: async () => undefined },
    signs: async () => ({ agents: [], unclear: false }),
  } as unknown as Tools;
  return { asked, sent, ducky: (...args: string[]) => run(args, tools) };
}

const app = { id: "p1", name: "App", here: true };

test("A command sends the names that the owner wrote, and prints the answer", async () => {
  const { asked, ducky } = terminal([app]);
  assert.equal(
    await ducky("settings", "limits"),
    [
      "Settings of App",
      "",
      "limits",
      "  limits.reviewers  Reviewers: 4",
      "      Default: 6",
      "      Allowed: 1 to 10",
      "  Text:",
      "      One.",
      "      [2JTwo.",
      "  List: none",
    ].join("\n"),
  );
  await ducky("bot", "show", "Reviewer", "--team", "My team");
  await ducky("team");
  assert.deepEqual(asked, [
    ...["/api/here", "/api/setup/settings?project=p1&name=limits"],
    ...["/api/setup/bots?team=My+team&name=Reviewer", "/api/setup/teams?"],
  ]);
  assert.equal(await ducky("team", "--json"), JSON.stringify(answer));
});

test("A command works in a folder without a project, when it can", async () => {
  const { asked, ducky } = terminal([{ ...app, here: false }]);
  await ducky("settings");
  assert.equal(asked.at(-1), "/api/setup/settings?");
  await assert.rejects(ducky("learned"), /This folder is in no project/);
  await assert.rejects(
    terminal([]).ducky("learned"),
    /Add one with ducky project add <folder>\./,
  );
});

test("Where a folder has several projects, the rest needs no choice", async () => {
  const two = [app, { ...app, id: "p2", name: "Site" }];
  const { asked, ducky, sent } = terminal(two);
  const shown = await ducky("settings", "limits");
  assert.equal(asked.at(-1), "/api/setup/settings?name=limits");
  assert.match(String(shown), /Without what only a project has\. .*\n.*App/);
  assert.equal(await ducky("account", "--json"), JSON.stringify(answer));
  await ducky("set", "limits.agents", "2");
  assert.deepEqual(sent, [
    [
      "/api/actions",
      {
        action: "set",
        input: { setting: "limits.agents", value: ["2"] },
      },
    ],
  ]);
  await assert.rejects(ducky("learned"), /several projects/);
  await assert.rejects(ducky("setup", "export"), /several projects/);
});

test("A command says what is wrong before it asks Ducky", async () => {
  const { asked, ducky } = terminal([app]);
  for (const [args, reason] of [
    [["bot", "fire"], /There is no fire here/],
    [["bot", "show"], /Give one name/],
    [["bot", "--team", "A", "--project", "B"], /--project or --team/],
    [["computer", "--project", "B"], /does not have one of these options/],
    [["update", "now"], /There is no now here/],
    [["learned", "now"], /takes no value/],
  ] as const)
    await assert.rejects(ducky(...args), reason, args.join(" "));
  assert.deepEqual(
    asked.filter((path) => path !== "/api/actions"),
    [],
  );
});

test("A command sends the words of the owner under their names, where they count", async () => {
  const { ducky, sent } = terminal([app]);
  assert.deepEqual(await ducky("set", "workflow.review", "A", "B"), {
    ...{ body: "Limit: 6 → 4\n", code: 0 },
  });
  await ducky("set", "workflow.on", "on", "--team", "My team");
  await ducky("project", "add", "../site", "--tool", "paseo");
  await ducky("project", "add", "~/site", "--computer", "Studio");
  await ducky("project", "clone", "Studio");
  assert.deepEqual(sent, [
    [
      "/api/actions",
      {
        ...{ action: "set", projectId: "p1" },
        input: { setting: "workflow.review", value: ["A", "B"] },
      },
    ],
    [
      "/api/actions",
      {
        action: "set",
        input: { setting: "workflow.on", value: ["on"], team: "My team" },
      },
    ],
    [
      "/api/confirmations/propose",
      { action: "project-add", input: { folder: "/site", tool: "paseo" } },
    ],
    [
      "/api/confirmations/propose",
      {
        action: "project-add",
        input: { folder: "~/site", computer: "Studio" },
      },
    ],
    [
      "/api/confirmations/propose",
      {
        ...{ action: "project-clone", projectId: "p1" },
        input: { computer: "Studio" },
      },
    ],
  ]);
  await assert.rejects(
    ducky("project", "add", "/site", "--project", "App"),
    /This is for all of Ducky/,
  );
  await assert.rejects(ducky("project", "list"), {
    message:
      "There is no list here. Write one of these: ducky project show App, ducky project add <folder>, ducky project clone <computer> [folder].",
  });
});

test("A word that no command has gets each command once", async () => {
  const install = row("update-install", "ducky", []);
  const { ducky } = terminal([app], {}, [install]);
  await assert.rejects(ducky("update", "nothing"), {
    message:
      "There is no nothing here. Write one of these: ducky update install.",
  });
});

test("What only one answer has is printed after what Ducky did", async () => {
  const once = { once: { text: "a\nb", until: "10:10" } };
  const { ducky } = terminal([app], once);
  assert.deepEqual(await ducky("project", "add", "/site"), {
    ...{ body: "Limit: 6 → 4\na\nb\nIt works until 10:10.\n", code: 0 },
  });
});

test("A setup file is written once, and sent as it is", async () => {
  const { asked, ducky, sent } = terminal([app]);
  const path = join(folder("setup"), "setup.json");
  assert.match(
    String(await ducky("setup", "export", path)),
    /^Wrote .*setup\.json\./,
  );
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), answer);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const own = JSON.stringify({ any: ["value"] });
  writeFileSync(path, own);
  await assert.rejects(ducky("setup", "export", path), /is there already/);
  assert.equal(readFileSync(path, "utf8"), own);
  assert.ok(asked.includes("/api/setup/export?project=p1"));
  await ducky("setup", "apply", path);
  await ducky("setup", "apply", path, "--team", "My team");
  const file = { any: ["value"] };
  assert.deepEqual(sent, [
    [
      "/api/confirmations/propose",
      { action: "setup-apply", projectId: "p1", input: { file } },
    ],
    [
      "/api/confirmations/propose",
      { action: "setup-apply", input: { file, team: "My team" } },
    ],
  ]);
  writeFileSync(path, "{");
  await assert.rejects(ducky("setup", "apply", path), /is not JSON/);
  await assert.rejects(ducky("setup", "apply", path + "x"), /not be read/);
  await assert.rejects(ducky("setup", "apply"), /ducky setup apply <file>/);
});
