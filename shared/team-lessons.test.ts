import "../testing/setup.ts";
import "../services/sample.fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { joined } from "./follow-sync.ts";
import { workbench } from "./harness.fixture.ts";
import { withPlaces } from "./harness.ts";
import { launchPrompt } from "./launch.ts";
import { type Bot } from "./schema/bots.ts";
import { type Harness } from "./schema/harness.ts";
import { instructionLimit, promptLimit } from "./schema/launch.ts";
import { teamId } from "./schema/team.ts";
import { withServices } from "./services.ts";
import { mostLessons, type TeamLesson } from "./schema/team-lessons.ts";
import {
  leakInLesson,
  lessonsHeading,
  lessonsIn,
  otherNameIn,
  ownerKey,
  placeIn,
  reachOf,
  refusedNow,
  teamProblem,
  withLessons,
  withOneMore,
  type FoundLesson,
} from "./team-lessons.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const at = "2026-01-01T00:00:00.000Z";
const later = "2026-02-01T00:00:00.000Z";

test("The lessons survive reading and writing, also with what a project adds below them", () => {
  const lessons = ["Correct each sentence that is not true any more.", "Test."];
  for (const text of ["", "Be kind.", "Be kind.\n- Always.\n", "\nA\n\n"]) {
    const whole = withLessons(text, lessons);
    assert.deepEqual(lessonsIn(whole), { text, lessons });
    assert.equal(
      withLessons(lessonsIn(whole).text, lessonsIn(whole).lessons),
      whole,
    );
  }
  const own = joined(withLessons("Be kind.", lessons), "- Only here.");
  assert.deepEqual(lessonsIn(own), {
    ...{ text: "Be kind.\n\n- Only here.", lessons },
  });
  assert.deepEqual(lessonsIn("- A normal list"), {
    ...{ text: "- A normal list", lessons: [] },
  });
  assert.equal(withLessons("Be kind.", []), "Be kind.");
  assert.ok(!withLessons("", []).includes(lessonsHeading));
});

test("A lesson has nothing that only one project has", () => {
  const titles = ["Move the blue garden shed"];
  const names = ["Poems", "example/verse-app", "verse-app", "example", "app"];
  const cases: [string, string | undefined][] = [
    ["Check the docs like in poems.", "the name of a project or an owner"],
    ["See Verse App.", "the name of a project or an owner"],
    ["Read example/verse-app first.", "the name of a project or an owner"],
    ["Read https://docs.test/page first.", "a link"],
    ["Read www.docs.test first.", "a link"],
    ["Read docs.example.com, then go on.", "a link"],
    ["Look at /srv/data first.", "a path"],
    ["Look at ./notes first.", "a path"],
    ["Look in src/parts/dates now.", "a path"],
    ["Look in (src/dates.ts:12).", "a path"],
    ["Read server/routes again.", "a path"],
    ["Read all of docs/, then go on.", "a path"],
    ["Update README.md, always.", "the name of a file"],
    ["Update “dates.ts”.", "the name of a file"],
    ["Run `check` first.", "code"],
    ["Ask @fern first.", "the name of an account"],
    ["It is as in #12.", "the number of a task or a pull request"],
    ["Set token=abcdefgh1234.", "something that looks like a secret"],
    ["Ask fern@mail.test first.", "an email address"],
    [
      "Never move the blue garden shed.",
      "the title of a task in Asana or Ducky",
    ],
    ["Check the text and/or the pictures, e.g. a map.", undefined],
    ["Try it on/off, 24/7, in CI/CD and for each Client/Server.", undefined],
    ["Write n/a when nothing is known.", undefined],
    // Three letters are also a normal word.
    ["Start the app, and read what it shows. Wait... then go on.", undefined],
    ["Take 2.5 seconds, i.e. a bit more.", undefined],
  ];
  for (const [text, expected] of cases)
    assert.equal(leakInLesson(text, titles, names), expected, text);
  // Also the title of a task in a list of the owner.
  const own = [{ ownList: titles[0] }];
  assert.match(leakInLesson(titles[0], own, []) ?? "", /^the title of a task/);
});

test("The same login in other letters is one owner, and on two services it is not", () => {
  const key = (login: string) => ownerKey("Sample-Owner/app", login);
  for (const [owner, account] of [
    ["Sample-Owner", "sample-owner"],
    ["sample-owner", "Sample-Owner"],
  ])
    assert.equal(reachOf(key(owner), key(account), []).personal, true);
  const elsewhere = ownerKey("sample:owner/app", "sample-owner");
  assert.notEqual(elsewhere, key("sample-owner"));
  assert.equal(reachOf(elsewhere, key("sample-owner"), []).personal, false);
});

test("Who can get a lesson depends on the owner of each project", () => {
  const [me, club, other] = ["github:me", "github:club", "github:other"];
  const project = (name: string, owner?: string, isPublic = false) => ({
    ...{ sourceId: "/" + name, name, owner },
    audience: isPublic ? ("public" as const) : ("private" as const),
  });
  const mixed = [
    ...[project("Poems", me), project("Songs", me, true)],
    ...[project("Maps", club), project("Notes")],
  ];
  assert.deepEqual(reachOf(me, me, mixed), {
    personal: true,
    marks: [
      { sourceId: "/Songs", why: "public" },
      { sourceId: "/Maps", why: "other" },
      { sourceId: "/Notes", why: "none" },
    ],
  });
  const own = [project("Maps", club), project("Roads", club, true)];
  assert.deepEqual(reachOf(club, me, own), {
    ...{ personal: false, marks: [{ sourceId: "/Roads", why: "public" }] },
  });
  for (const one of [project("Songs", other), project("Songs")])
    assert.equal(
      reachOf(club, me, [...own, one]).why,
      "Lessons from the repositories of club stay with club. Songs in this team belongs to another owner, or has none.",
    );
});

test("The name of another project is found as whole words, unless this project has it", () => {
  const others = [
    { name: "Ink", repository: "example/verse-app" },
    { name: "Shared", repository: "example/tools" },
  ];
  const own = { name: "shared", repository: "example/songs", rules: [""] };
  const cases: [string, string | undefined][] = [
    ["Do it as in INK.", "Ink"],
    ["Do it as in “ink”, always.", "Ink"],
    ["Do it as in example/Verse-App.", "example/verse-app"],
    ["Do it as in the verse app.", "verse-app"],
    ["Think about inks.", undefined],
    ["Use the shared code.", undefined],
    ["Do it well.", undefined],
  ];
  for (const [text, name] of cases)
    assert.equal(otherNameIn(text, others, own), name, text);
  const rules = ["Never draw with ink."];
  assert.equal(otherNameIn("Use ink.", others, { ...own, rules }), undefined);
});

const source = (n: number, repository = `me/app-${n}`) => ({
  ...{ projectId: uuid(100 + n), repository, rule: uuid(200 + n) },
});

const found = (
  id: number,
  sources: ReturnType<typeof source>[],
  more: Partial<FoundLesson> = {},
): FoundLesson => ({
  ...{ id: uuid(id), team: "my-team", text: `Lesson ${id}.`, sources },
  ...{ owner: "github:me", personal: true, ...more },
});

test("A lesson needs two repositories, and two wait at most", () => {
  assert.deepEqual(placeIn([], [found(1, [source(1)])], at), []);
  const twice = [source(1, "me/one"), source(2, "me/one")];
  assert.deepEqual(placeIn([], [found(1, twice)], at), []);
  const first = placeIn([], [found(1, [source(1), source(2)])], at);
  assert.deepEqual(first, [
    { ...found(1, [source(1), source(2)]), at, state: "proposed" },
  ]);
  const more = [
    found(2, [source(3), source(4)]),
    found(3, [source(5), source(6)]),
  ];
  assert.deepEqual(
    placeIn(first, more, at).map((l) => l.id),
    [uuid(2)],
  );
  // One that the owner cannot see any more takes no place.
  assert.deepEqual(
    placeIn(first, more, at, (l) => l.id !== uuid(1)).map((l) => l.id),
    [uuid(2), uuid(3)],
  );
});

test("The same rule or the ID adds the sources to a known lesson, and changes nothing else", () => {
  const [known] = placeIn([], [found(1, [source(1), source(2)])], at);
  for (const state of ["proposed", "accepted"] as const) {
    const now = { ...known, state };
    const grown = { ...now, sources: [1, 2, 3].map((n) => source(n)) };
    const byRule = found(9, [source(2), source(3)]);
    assert.deepEqual(placeIn([now], [byRule], later), [grown]);
    const byId = found(9, [source(3)], { lesson: known.id });
    assert.deepEqual(placeIn([now], [byId], later), [grown]);
    // The same answer again changes nothing.
    assert.deepEqual(placeIn([grown], [byRule], later), []);
  }
  // Another owner has lessons of its own.
  const other = found(9, [source(3), source(4)], {
    ...{ owner: "github:club", personal: false, lesson: known.id },
  });
  assert.deepEqual(
    placeIn([known], [other], later).map((l) => l.id),
    [uuid(9)],
  );
});

test("A refused lesson comes back after two more repositories, if there is a place", () => {
  const [known] = placeIn([], [found(1, [source(1), source(2)])], at);
  const refused = refusedNow(known, at);
  assert.deepEqual(refused.refusedWith, ["me/app-1", "me/app-2"]);
  const [one] = placeIn([refused], [found(9, [source(2), source(3)])], later);
  assert.deepEqual([one.state, one.sources.length], ["refused", 3]);
  const next = found(9, [source(1), source(4)]);
  const [back] = placeIn([one], [next], later);
  assert.deepEqual(
    [back.state, back.again, back.text, back.at, back.refusedWith],
    ["proposed", true, known.text, later, undefined],
  );
  const waiting = [
    ...placeIn([], [found(5, [source(5), source(6)])], at),
    ...placeIn([], [found(6, [source(7), source(8)])], at),
  ];
  const [still] = placeIn([one, ...waiting], [next], later);
  assert.deepEqual([still.state, still.sources.length], ["refused", 4]);
  // With a place again, the next answer brings it back.
  assert.equal(placeIn([still], [next], later)[0].state, "proposed");
});

const team = "team-00000000-0000-4000-8000-000000000001" as const;

const bot = (sourceId: string, instructions: string, n = 1): Bot => ({
  ...{ id: uuid(300 + n), sourceId, name: "Builder", picture: "cat" },
  ...{ kind: "implementer", comments: false, instructions },
  settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
});

const places = (bots: Bot[], ...follows: string[]) => ({
  bots,
  teams: [
    { id: "my-team" as const, name: "My team" },
    { id: team, name: "Club" },
  ],
  follows: follows.map((sourceId) => ({ sourceId, team, bots: [] })),
});

const lesson = (more: Partial<TeamLesson> = {}): TeamLesson => ({
  ...found(1, [source(1), source(2)]),
  ...{ at, state: "accepted", ...more },
});

test("A bot has ten lessons at most, and none of another team", () => {
  const nobody = () => undefined;
  const lines = Array.from({ length: 11 }, (_, i) => `Check ${i}.`);
  const with_ = (count: number, sourceId = "my-team") =>
    places([bot(sourceId, withLessons("", lines.slice(0, count)))]);
  assert.deepEqual(teamProblem(with_(9), with_(10), [], nobody), {
    unknown: [],
  });
  assert.match(
    teamProblem(with_(10), with_(11), [], nobody).problem!,
    /^Builder has 11 lessons, and 10 is the most/,
  );
  // One that had them already, and that this save does not change.
  assert.equal(
    teamProblem(with_(11), with_(11), [], nobody).problem,
    undefined,
  );
  const theirs = places([bot(team, withLessons("", ["check, 0"]))]);
  const known = lesson({ text: "Check 0." });
  assert.match(
    teamProblem(places([]), theirs, [known], nobody).problem!,
    /“Check 0\.” belongs to My team/,
  );
  const both = [known, lesson({ text: "Check 0.", team })];
  assert.equal(
    teamProblem(places([]), theirs, both, nobody).problem,
    undefined,
  );
});

test("A lesson of an organization stays with the projects of this owner", () => {
  const club = lesson({
    ...{ team, text: "Check it.", personal: false, owner: "github:club" },
  });
  const after = places([bot(team, withLessons("", ["Check it."]))], "/maps");
  const check = (owner?: string | null, of = club) =>
    teamProblem(places([]), after, [of], () =>
      owner === undefined ? undefined : { owner, name: "Maps" },
    );
  assert.deepEqual(check(), { unknown: ["/maps"] });
  assert.deepEqual(check("github:club"), { unknown: [] });
  for (const owner of ["github:me", null])
    assert.match(
      check(owner).problem!,
      /“Check it\.” comes from the repositories of club, and Maps .* Remove this lesson/,
    );
  // A save that does not change this team is not about it.
  assert.deepEqual(
    teamProblem(after, after, [club], () => undefined),
    { unknown: [] },
  );
  // Nor one that adds nothing to it: another bot changes, and a project leaves.
  const before = {
    ...places([...after.bots, bot(team, "Be kind.", 2)], "/maps", "/songs"),
  };
  const less = places([...after.bots, bot(team, "Be brief.", 2)], "/maps");
  const moved = () => ({ owner: "github:other", name: "Maps" });
  assert.deepEqual(teamProblem(before, less, [club], moved), { unknown: [] });
  // One more project or one more bot is checked.
  assert.ok(teamProblem(less, before, [club], moved).problem);
  const more = [...after.bots, bot(team, after.bots[0].instructions, 2)];
  assert.ok(teamProblem(before, places(more, "/maps"), [club], moved).problem);
  // Nobody has to ask for a personal one, or for one that no bot has.
  assert.deepEqual(check(undefined, { ...club, personal: true }), {
    unknown: [],
  });
  assert.deepEqual(check(undefined, { ...club, text: "Another one." }), {
    unknown: [],
  });
});

test("A bot with ten lessons gets another one only in the place of one of them", () => {
  const nine = Array.from({ length: 9 }, (_, i) => `Check part ${i} twice.`);
  const ten = [...nine, "Read the log."];
  const lesson = "Try it with an empty field.";
  const own = (lessons: string[]) => withLessons("Be kind.", lessons);
  assert.equal(withOneMore("Be kind.", lesson), own([lesson]));
  assert.equal(withOneMore(own(nine), lesson), own([...nine, lesson]));
  // It has it already, in other letters.
  assert.equal(withOneMore(own(ten), "read the LOG"), own(ten));
  assert.equal(withOneMore(own(ten), lesson), undefined);
  assert.equal(withOneMore(own(ten), lesson, "Not one of them."), undefined);
  assert.equal(
    withOneMore(own(ten), lesson, "Read the log."),
    own([...nine, lesson]),
  );
});

test("The longest instructions, full of lessons, fit beside the longest note of a harness", () => {
  const project = withServices({
    ...{ id: uuid(2), name: "App", repository: "example/app" },
    ...{ sourceId: "/app", workspaceId: "/app", workspaceName: "Base" },
    tasks: { tracker: "github" },
  });
  const lessons = Array.from({ length: mostLessons }, (_, i) =>
    String(i).padEnd(300, "x"),
  );
  const block = withLessons("Of the bot.", lessons);
  const instructions =
    "x".repeat(instructionLimit.project - block.length) + block;
  assert.equal(lessonsIn(instructions).lessons.length, mostLessons);
  const note = "n".repeat(300);
  const uses = { build: { skill: "s".repeat(64), note } };
  const harness = { ...workbench, uses } as Harness;
  const places = () => ({ harnesses: [{ place: teamId, harness }] });
  const text = withPlaces(places(), () =>
    launchPrompt(
      {
        ...{ requestId: uuid(1), projectId: project.id, profile: "auto" },
        ...{ orchestrator: "paseo", provider: "codex", worktreeId: "/topic" },
        ...{ instructions, taskId: "1".repeat(32) },
      },
      { agents: [], tasks: [], prs: [], errors: {}, projects: [project] },
    ),
  );
  assert.ok(text.includes(note));
  assert.ok(text.includes(instructions));
  assert.ok(text.length < promptLimit.project, String(text.length));
});
