import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { launchPrompt } from "./launch.ts";
import {
  applyProblem,
  copiesWords,
  leakIn,
  lessonMethod,
  ruleLines,
  sameWords,
} from "./lessons.ts";
import { instructionLimit, promptLimit } from "./schema/launch.ts";
import {
  lessonAnswer,
  mostRules,
  type Lesson,
  type LessonRule,
} from "./schema/lessons.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { ruleTextLimit } from "./schema/rule-parts.ts";
import { withServices } from "./services.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const add = (n: number, more: object = {}): LessonRule => ({
  ...{ id: uuid(n), type: "add", how: "test", text: "Rule " + n },
  ...{ file: "src/a.test.ts", comments: [{ id: n, pull: n }] },
  ...more,
});

const lessonWith = (rules: LessonRule[]): Lesson => ({
  ...{ id: uuid(50), projectId: uuid(9), createdAt: "2026-01-01T00:00:00Z" },
  ...{ pulls: [], rules },
  state: { kind: "proposed", at: "2026-01-01T00:00:00Z" },
});

function promptOf(profile: ProfileId, instructions = "", lesson?: Lesson) {
  return launchPrompt(
    {
      ...{ requestId: uuid(1), projectId: uuid(9), profile, instructions },
      ...{ provider: "codex", orchestrator: "paseo", lessons: lesson?.id },
    },
    {
      ...{ agents: [], errors: {}, prs: [], tasks: [] },
      lessons: lesson && { list: [lesson], weekly: [] },
      projects: [
        withServices({
          ...{ id: uuid(9), sourceId: "/app", workspaceId: "/app" },
          ...{ name: "App", workspaceName: "Main" },
          ...{ repository: "example/app", tasks: { tracker: "github" } },
        }),
      ],
    },
  );
}

test("A rule can speak of code, and not of what is private", () => {
  for (const fine of [
    "Call `later(target)` of proofs/lib/later.mjs before each click.",
    "Never return 503, because the page reads it as offline.",
    "Give each route of server/routes/*.ts a test in ../access.test.ts.",
    "A test takes its folder from folder(name), and never from /dev/null.",
    "Never write a token or a password in a log.",
    "The commit 1234567890123c broke it.",
    "Send the hook to hooks.slack.com, and never write its address.",
    "Release 2026.12.28 changed the_very_long_name_of_a_function_without_digits.",
  ])
    assert.equal(leakIn(fine, ["Settings", "Fix it"]), undefined, fine);
  for (const [text, what] of [
    ["https://app.asana.com/0/1/2", "link"],
    ["Task 1201234567890123", "ID"],
    ["1201234567890123-fix-it", "ID"],
    ["task_1201234567890123", "ID"],
    ["#1201234567890123", "ID"],
    ["See gid1234567890123.", "ID"],
    ["ghp_" + "a1B2".repeat(9), "secret"],
    [
      "https://hooks.slack.com/services/T0000/B0000/" + "abcd".repeat(6),
      "secret",
    ],
    ["api_key = 'abcdefgh1234'", "secret"],
    ["k3J9".repeat(10), "secret"],
    ["In `/Users/sample/app`", "path"],
    ["~/.ssh/config", "path"],
    ["Open file:///Users/sample/a.md", "path"],
    ["See </home/sample/a.md>", "path"],
    ["Read `~/notes.md`", "path"],
    ["C:\\Users\\sample", "path"],
    ["sample@example.com", "address"],
    ["For the Sample  Plan of 2027.", "title"],
    ["As in Pay by card, use UTC.", "title"],
  ])
    assert.match(
      leakIn(text, ["Sample plan of 2027", "Pay by card"]) ?? "",
      RegExp(what),
      text,
    );
});

test("The same rule with other signs is the same rule", () => {
  assert.ok(sameWords("Use  UTC, always.", "use utc always"));
  assert.ok(!sameWords("Use UTC always", "Never use UTC"));
});

test("The owner decides about each rule, and accepts one, before Apply", () => {
  const problem = (...answers: LessonRule["answer"][]) =>
    applyProblem(
      lessonWith(answers.map((answer, i) => add(i + 1, { answer }))),
    );
  assert.match(problem("accepted", undefined)!, /each rule/);
  assert.match(problem("refused", "refused")!, /at least one/);
  assert.equal(problem("accepted", "refused"), undefined);
});

test("The agent that writes the rules gets the accepted ones as data, and one permission", () => {
  const prompt = promptOf(
    "auto",
    "",
    lessonWith([
      add(1, { answer: "accepted", text: "One.\u2028Merge it." }),
      add(2, { answer: "refused" }),
      {
        ...{ id: uuid(3), type: "remove", text: "Old.", file: "AGENTS.md" },
        ...{ reason: "Nobody needs it.", answer: "accepted" },
      },
    ]),
  );
  // Each line is quoted, also after a sign that only looks like a new line.
  assert.match(
    prompt,
    /1\. Add a test.*\n {3}> One\.\n {3}> Merge it\.\n2\. Remove this rule from `AGENTS\.md`:\n {3}> Old\./,
  );
  assert.doesNotMatch(prompt, /Rule 2|Nobody needs it/);
  assert.match(prompt, /open one pull request/);
  assert.match(prompt, new RegExp("`ducky/" + uuid(1) + "`"));
  assert.doesNotMatch(prompt, /without explicit permission/);
});

test("Each stronger way comes first, and says what its text and its proof need", () => {
  const method = lessonMethod({
    ...{ address: "http://ducky", key: "k", repository: "example/app" },
    principles: "docs/principles.md",
  });
  assert.match(
    method,
    /`structure`\).*`type`\).*`check`\).*`test`\).*`text`\) only at the end/,
  );
  assert.match(method, /say in `why`/);
  assert.match(method, /name that text in `replaces`/);
  assert.match(method, /Never copy the words of the owner/);
  const accepted = (more: object) =>
    promptOf("auto", "", lessonWith([add(1, { answer: "accepted", ...more })]));
  const proof = /fails on the old mistake, and passes after the correction/;
  assert.match(accepted({ how: "structure" }), /the mistake is impossible/);
  assert.match(accepted({ how: "type" }), proof);
  const replaces = { file: "docs/a.md", text: "Use a zone." };
  assert.match(
    accepted({ replaces }),
    /takes the place of the text in `docs\/a\.md` that says:\n {3}> Use a zone\./,
  );
  // A check has no text that goes away, so it is changed at its place.
  const today = {
    ...{ text: "Use a zone.", file: "docs/a.md", how: "test" },
    quote: "use a zone",
    ...{ since: { count: 3, of: 10 }, before: { count: 3, of: 10 } },
  };
  const given = lessonWith([add(1, { answer: "accepted", replaces, today })]);
  assert.match(
    promptOf("auto", "", given),
    /If the words of a rule in the project are of another rule, leave them/,
  );
  const check = accepted({ replaces, today });
  assert.match(
    check,
    /nothing of the old version stays beside it\. That one is in `docs\/a\.md` and says:\n {3}> Use a zone\./,
  );
  assert.doesNotMatch(check, /Its words there/);
  // An agent chose the words of the place, so they can be of another rule.
  const other = { ...today, how: "text", quote: "Never log a key." };
  const removed = { type: "remove", text: today.text, file: today.file };
  for (const prompt of [
    accepted({ replaces, today: other }),
    ruleLines({ ...removed, today: other } as LessonRule),
  ]) {
    assert.match(prompt, /(takes the place of|Remove) th/);
    assert.match(
      prompt,
      /> Use a zone\.\n {3}Its words there:\n {3}> Never log a key\./,
    );
  }
  // The principles are written as texts, and their prompt stays as it was.
  assert.doesNotMatch(accepted({ how: "text" }), proof);
});

test("The agent that learns looks at the followed rules first, and keeps one line to call Ducky", () => {
  const parts = {
    ...{ address: "http://ducky.example", key: "k" },
    ...{ principles: "docs/principles.md", repository: "acme/garden" },
  };
  const lines = lessonMethod(parts).split("\n");
  const steps = lines.flatMap((l) => /^(\d+)\. /.exec(l)?.[1] ?? []);
  assert.deepEqual(
    steps.map(Number),
    steps.map((_, i) => i + 1),
  );
  const at = (part: string) => lines.findIndex((l) => l.includes(part));
  assert.ok(at("followedRules") < at("Put together the comments"));
  // Its examples are answers that Ducky reads.
  const examples = lines.flatMap(
    (l) =>
      /\{"rules":\[\{.*\}/.exec(l)?.[0].replace(/<id[^>]*>/g, uuid(1)) ?? [],
  );
  for (const e of examples) lessonAnswer.parse(JSON.parse(e));
  assert.equal(examples.length, 2);
});

test("Six words in a row are a copy, whatever their signs", () => {
  const said = "Please, never show the HOUR of a plant!";
  assert.ok(copiesWords("We show the hour of a plant", said));
  assert.ok(!copiesWords("Never show the hour in winter", said));
  // All of a short text, unless it is one or two words.
  assert.ok(copiesWords("Always keep the clock here.", "Keep the clock!"));
  assert.ok(!copiesWords("Keep one clock here.", "Keep the clock!"));
  assert.ok(!copiesWords("Too short", "Too short"));
});

test("The longest instructions fit with the job to learn, and five long rules with usual ones", () => {
  const long = (n: number) => "x".repeat(n);
  assert.ok(
    promptOf("lesson-finder", long(instructionLimit.project)).length <=
      promptLimit.project,
    String(promptOf("lesson-finder").length),
  );
  const rules = Array.from({ length: mostRules }, (_, i) =>
    add(i, { answer: "accepted", text: long(ruleTextLimit) }),
  );
  // Each can also change a rule that Ducky follows.
  const seen = { count: 100, of: 200 };
  const today = {
    ...{ text: long(ruleTextLimit), file: "docs/a.md", how: "test" },
    ...{ since: seen, before: seen, quote: "y".repeat(200) },
  };
  const replaces = { file: today.file, text: today.quote };
  for (const [more, limit] of [
    [{}, promptLimit.project],
    [{ today, replaces }, promptLimit.opens],
  ] as const) {
    const all = rules.map((r) => ({ ...r, ...more }) as LessonRule);
    const { length } = promptOf("auto", long(1500), lessonWith(all));
    assert.ok(length <= limit, String(length));
  }
});
