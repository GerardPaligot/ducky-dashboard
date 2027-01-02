import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type SetupAnswer } from "../shared/schema/setup.ts";
import { run, type Tools } from "./commands.ts";
import { type Service } from "./service.ts";
import { allowedText } from "./setup.ts";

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

function terminal(projects: { id: string; name: string; here: boolean }[]) {
  const asked: string[] = [];
  const read = async (path: string) => {
    asked.push(decodeURIComponent(path).replace(/^(\/api\/here).*/, "$1"));
    return path.startsWith("/api/here")
      ? { value: { projects }, raw: "" }
      : answer;
  };
  const service = () => ({ read, readOwn: read }) as unknown as Service;
  const tools = {
    ...{ service, folder: "/app", git: async () => undefined },
    signs: async () => ({ agents: [], unclear: false }),
  } as unknown as Tools;
  return { asked, ducky: (...args: string[]) => run(args, tools) };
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

test("A command says what is wrong before it asks Ducky", async () => {
  const { asked, ducky } = terminal([app]);
  for (const [args, reason] of [
    [["bot", "fire"], /There is no fire here/],
    [["bot", "show"], /Give one name/],
    [["bot", "--team", "A", "--project", "B"], /--project or --team/],
    [["team", "--project", "B"], /does not have one of these options/],
    [["update", "now"], /takes no value/],
  ] as const)
    await assert.rejects(ducky(...args), reason, args.join(" "));
  assert.deepEqual(asked, []);
});

test("allowedText says each form of value", () => {
  assert.equal(
    allowedText({
      kind: "choice",
      of: [
        { value: "on", name: "On" },
        { value: "off", name: "You open it" },
      ],
    }),
    "on, off (You open it)",
  );
  assert.equal(
    allowedText({ kind: "number", min: 1, max: 20, words: ["none"] }),
    "1 to 20, none",
  );
  assert.equal(
    allowedText({ kind: "list", most: 2, of: ["A", "B"] }),
    "up to 2 of A, B",
  );
  assert.equal(
    allowedText({ kind: "text", most: 60 }),
    "a text of up to 60 characters",
  );
});
