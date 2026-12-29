import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { launchPrompt } from "./launch.ts";
import {
  countFindings,
  fillLocal,
  leakOf,
  localBlanks,
  readyCommit,
  reviewPlaceOf,
  reviewSummary,
  secretNote,
  unansweredIn,
  reviewRules,
} from "./local.ts";
import { type Bot } from "./schema/bots.ts";
import { kindFor } from "./schema/kinds.ts";
import {
  instructionLimit,
  promptLimit,
  type LaunchRequest,
} from "./schema/launch.ts";
import {
  sentFixes,
  sentReview,
  shownLocal,
  type LocalFinding,
} from "./schema/local.ts";
import { canPost, profiles, type ProfileId } from "./schema/profiles.ts";
import { type Run, type ShownRun, type Workflow } from "./schema/workflows.ts";
import { firstWorkflow } from "./workflows-bots.ts";
import { settledSteps, showRun, startsNext } from "./workflows-runs.ts";
import { stepsAfter } from "./workflows-steps.ts";
import { isReviewedHere, runLabel, stepState } from "./workflows-words.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sha = (letter: string) => letter.repeat(40);
const sourceId = "/repo";
const bot = (n: number, use: ProfileId, extra: Partial<Bot> = {}): Bot => ({
  ...{ id: uuid(n), sourceId, name: "Bot " + n, picture: "cat" },
  settings: { orchestrator: "paseo", account: "work", provider: "claude" },
  ...{ kind: kindFor(use), instructions: "Be brief.", comments: false },
  ...extra,
});
const project = {
  ...{ id: uuid(1), name: "App", repository: "Example/App", sourceId },
  ...{ workspaceId: "w", workspaceName: "main" },
  tasks: { tracker: "github" as const, projectId: "example/app" },
} as unknown as Parameters<typeof stepsAfter>[1]["project"];
const request: LaunchRequest = {
  ...{ requestId: uuid(9), orchestrator: "orca", projectId: project.id },
  ...{ taskId: "example/app#12", profile: "auto", provider: "codex" },
  instructions: "",
};
const steps = (
  bots: Bot[],
  {
    fix = "author",
    local = { summary: true },
    uses,
  }: {
    fix?: string;
    local?: { summary: boolean } | null;
    uses?: Workflow["uses"];
  } = {},
) =>
  stepsAfter(request, {
    workflow: {
      ...firstWorkflow(sourceId),
      ...{ on: true, openPR: true, fix, uses },
      review: bots.filter((b) => b.id !== fix).map((b) => b.id),
    },
    ...{ bots, project, base: "develop" },
    comments: { account: "robot", audience: "public" },
    local: local ?? undefined,
    ids: {
      ...{ commit: uuid(20), open: uuid(21), fix: uuid(23) },
      review: Object.fromEntries(bots.map((b, i) => [b.id, uuid(30 + i)])),
      conflicts: [uuid(24), uuid(25), uuid(26)],
    },
  });

const finding = (
  n: number,
  extra: Partial<LocalFinding> = {},
): LocalFinding => ({
  id: `${uuid(30)}.${n}`,
  ...{ runId: request.requestId, reviewer: uuid(30), commit: sha("a") },
  ...{ at: "2026-01-02T00:00:00.000Z", type: "fix" },
  ...{ file: "src/a.ts", line: 3, text: "The count is wrong." },
  ...extra,
});
const answered = "2026-01-03T00:00:00.000Z";
const fixed = {
  answer: { kind: "fixed" as const, at: answered, commit: sha("b") },
};
const refused = {
  answer: { kind: "refused" as const, at: answered, reason: "It is asked." },
};

test("A project reviews on GitHub until the owner chooses Ducky", () => {
  assert.deepEqual(reviewPlaceOf(undefined, sourceId), {
    ...{ sourceId, in: "github", summary: true },
  });
  const place = { sourceId, in: "ducky" as const, summary: false };
  assert.equal(reviewPlaceOf([place], sourceId), place);
  assert.equal(reviewPlaceOf([place], "/other").in, "github");
});

test("In Ducky first, every step before the pull request forbids GitHub", () => {
  const fixer = bot(3, "review-fixer");
  for (const fix of ["author", fixer.id]) {
    // Whether a bot comments on GitHub changes nothing here.
    for (const comments of [true, false]) {
      const next = steps([bot(2, "reviewer", { comments }), fixer], { fix });
      assert.match(next.local!.prompt, /Do not push, do not open/);
      const [review] = next.review!;
      assert.equal(review.comments, undefined);
      assert.match(review.prompt, /Do not push, and write nothing on GitHub/);
      assert.doesNotMatch(
        review.prompt,
        /gh api|publish one review|Report findings locally/,
      );
      assert.match(next.fix!.prompt, /If there is none yet, do not push/);
      assert.doesNotMatch(next.fix!.prompt, /resolve the thread|gh api/);
      for (const { prompt } of [next.local!, review, next.fix!])
        assert.doesNotMatch(
          prompt,
          /If you open a pull request|pull\/|90000000000|0{40}|<number of the pull request>/,
        );
      // What Ducky adds is visible before the start.
      for (const blank of [
        localBlanks.address,
        localBlanks.key,
        localBlanks.commit,
      ])
        assert.ok(review.prompt.includes(blank), blank);
      for (const blank of [
        ...[localBlanks.address, localBlanks.fixKey],
        ...[localBlanks.commit, localBlanks.pull],
      ])
        assert.ok(next.fix!.prompt.includes(blank), blank);
    }
  }
});

test("The pull request has the summary only when the project wants it", () => {
  const reviewers = [bot(2, "reviewer")];
  assert.ok(steps(reviewers).open!.prompt.includes(localBlanks.summary));
  const without = steps(reviewers, { local: { summary: false } }).open!.prompt;
  assert.ok(!without.includes(localBlanks.summary));
  // Another agent can have made the commits that fix the findings.
  assert.match(without, /also when another agent made them/);
});

test("The steps of a task on GitHub do not change", () => {
  const next = steps([bot(2, "reviewer", { comments: true })], { local: null });
  assert.equal(next.local, undefined);
  assert.match(next.review![0].prompt, /publish one review/);
  assert.match(next.open!.prompt, /unpushed commits that are not yours/);
  // Without a reviewer there is nothing to do in Ducky first.
  assert.equal(steps([]).local, undefined);
  assert.deepEqual(steps([]), steps([], { local: null }));
});

test("Without its design, a task in Ducky keeps who fixes the other findings", () => {
  const next = steps([bot(2, "reviewer"), bot(4, "architecture-reviewer")]);
  next.review![1].withDesign = true;
  const left = settledSteps(next, false);
  assert.deepEqual(
    left.review!.map((r) => r.bot!.id),
    [uuid(2)],
  );
  assert.ok(left.fix && left.local);
  assert.equal(
    settledSteps({ ...next, review: [next.review![1]] }, false).fix,
    undefined,
  );
});

test("Every prompt of a review in Ducky fits with the longest instructions", () => {
  const instructions = "a".repeat(instructionLimit.project);
  const filled = {
    ...{ address: "http://127.0.0.1:41790", commit: sha("a") },
    ...{ key: "k".repeat(43), fixKey: "k".repeat(43), pull: "#123456" },
  };
  for (const { id } of profiles.filter((p) => canPost(p.id))) {
    const [{ profile, prompt }] = steps([bot(2, id, { instructions })], {
      uses: { [uuid(2)]: id },
    }).review!;
    assert.equal(profile, id);
    const { length } = fillLocal(prompt, filled);
    assert.ok(length <= promptLimit.project, `${id}: ${length}`);
  }
  const fixer = bot(3, "review-fixer", { instructions });
  const next = steps([bot(2, "reviewer"), fixer], { fix: fixer.id });
  assert.ok(fillLocal(next.fix!.prompt, filled).length <= promptLimit.project);
  const many = Array.from({ length: 200 }, (_, n) =>
    finding(n % 100, { text: "é".repeat(500) }),
  );
  const { length } = fillLocal(next.open!.prompt, {
    summary: reviewSummary(many),
  });
  assert.ok(length <= promptLimit.project, `open: ${length}`);
});

test("A review by hand of the same pull request writes in Ducky too", () => {
  const url = "https://github.com/Example/App/pull/13";
  const run = showRun({
    ...{ id: uuid(9), projectId: project.id, title: "Task" },
    ...{ createdAt: answered, next: steps([bot(2, "reviewer")]) },
    ...{ pull: { number: 13, url }, state: { kind: "ready", at: answered } },
  });
  const pr = {
    ...{ number: 13, title: "Title", url, branch: "topic" },
    ...{ baseRefName: "develop", headRefOid: sha("a") },
    review: "unknown" as const,
  };
  const prompt = (
    runs: ShownRun[],
    number = 13,
    profile: "reviewer" | "tester" = "reviewer",
  ) =>
    launchPrompt(
      {
        ...{ requestId: uuid(50), projectId: project.id, orchestrator: "orca" },
        ...{ profile, provider: "codex", instructions: "" },
        ...{ prNumber: number, revision: sha("a") },
      },
      {
        ...{ agents: [], errors: {}, tasks: [] },
        ...{ projects: [project], workflows: { saved: [], runs } },
        prs: [pr, { ...pr, number: 14, url: url.replace("13", "14") }],
      },
    );
  assert.ok(prompt([run]).includes(localBlanks.key));
  assert.match(prompt([run]), /Fetch the PR head and check it out detached/);
  // It sends no report, so its answer says what it did not check. A step has its report.
  assert.match(prompt([run]), /could not check a part, add `"note"`/);
  assert.match(
    prompt([run], 13, "tester"),
    /criteria were not tested.*add `"note"`/,
  );
  for (const profile of ["reviewer", "tester"] as const)
    assert.doesNotMatch(steps([bot(2, profile)]).review![0].prompt, /"note"/);
  for (const other of [
    prompt([]),
    prompt([run], 14),
    prompt([{ ...run, local: undefined }]),
    prompt([{ ...run, dismissed: true }]),
  ]) {
    assert.ok(!other.includes(localBlanks.key));
    assert.match(other, /Report findings locally/);
  }
});

test("The author names the commit in the last line of its answer", () => {
  const line = "Ready for review: " + sha("a");
  assert.equal(readyCommit(`Done.\n${line}\n`), sha("a"));
  assert.equal(readyCommit(`**Ready for review:** \`${sha("a")}\`.`), sha("a"));
  // Its last line can be in a code block.
  for (const fence of ["```", "~~~~"])
    assert.equal(
      readyCommit(`Done.\n${fence}text\n${line}\n${fence}\n`),
      sha("a"),
    );
  for (const other of [
    ...["```\n```", line + "\nOne question.\n```"],
    ...["", line + "\nOne question.", "Ready for review: abc1234"],
    `I could not write "${line}"`,
  ])
    assert.equal(readyCommit(other), undefined, other);
});

test("A finding names a file of the repository, and nothing else", () => {
  const read = (more: object) =>
    sentReview.safeParse({
      findings: [{ file: "src/a.ts", type: "fix", text: "Wrong.", ...more }],
    }).success;
  for (const file of [
    ...["a.ts", "src/[id]/page.tsx", ".github/workflows/ci.yml"],
    ...["a..b/c.ts", "src/été.md", "c:a.ts", "src/C:/a.ts"],
  ])
    assert.ok(read({ file }), file);
  for (const file of [
    ...["", "/etc/passwd", "~/a", "../a", "a/../b", "a/..", "./a", "a/./b"],
    ...["a\nb", "a\0b", "\\\\host\\a", "a\u2028b", "a\u202eb", "a\u200bb"],
    ...["C:\\Users\\sample\\a.txt", "c:/sample/a.txt"],
  ])
    assert.ok(!read({ file }), JSON.stringify(file));
  for (const more of [
    ...[{ line: 0 }, { line: 1.5 }, { type: "bug" }, { text: " " }],
    ...[{ text: "a\nb" }, { text: "a".repeat(501) }, { id: "1" }],
    // The direction of the text, and what nobody sees.
    ...["\u202e", "\u2066", "\u200b", "\ufeff", "\u00ad", "\u200d"].map(
      (c) => ({
        text: `a${c}b`,
      }),
    ),
  ])
    assert.ok(!read(more), JSON.stringify(more).slice(0, 40));
  for (const text of ["👩‍💻", "👩🏽‍💻 👨‍👩‍👧", "❤️‍🔥", "e\u0301"])
    assert.ok(read({ text }), text);
  assert.ok(sentReview.safeParse({ findings: [] }).success);
  assert.ok(!sentReview.safeParse({}).success);
});

test("An answer says what became of a finding", () => {
  const read = (answer: object) =>
    sentFixes.safeParse({ answers: [{ id: `${uuid(30)}.0`, ...answer }] })
      .success;
  assert.ok(read({ answer: "fixed", commit: sha("b") }));
  assert.ok(read({ answer: "refused", reason: "No.", secret: true }));
  assert.ok(!read({ answer: "fixed" }));
  assert.ok(!read({ answer: "fixed", commit: "abc1234" }));
  assert.ok(!read({ answer: "refused" }));
  assert.ok(!sentFixes.safeParse({ answers: [] }).success);
});

test("A text with a secret is refused, and the name of a file is not", () => {
  const files = [
    "db/20240101120000_add_users.sql",
    "home/page.ts",
    "src/3f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c-fixture.json",
  ];
  for (const text of [
    "The index in db/20240101120000_add_users.sql is missing.",
    "`20240101120000_add_users.sql:12` drops a column.",
    "See src/3f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c-fixture.json, line 4.",
    "home/page.ts reads it twice since 1a2b3c4d5e6f.",
  ])
    assert.equal(leakOf(text, files), undefined, text);
  for (const text of [
    "The key is ghp_" + "a1".repeat(12),
    "password=hunter2hunter2 is in the code.",
    "It is in /Users/someone/app.",
    "home/page.ts has token: abcdefgh12345678",
    "See https://app.asana.com/0/1/2.",
  ])
    assert.ok(leakOf(text, files), text);
  assert.ok(leakOf("Fix the login of the app now", [], ["Login of the app"]));
  // The name of a file is a part of this title.
  const title = "Crash in home/page.ts at the start";
  assert.ok(leakOf(`It is the ${title}.`, files, [title]));
});

test("The owner lets the missing answers pass only for the findings that were there", () => {
  const all = [finding(0), finding(1, fixed), finding(2, refused)];
  assert.deepEqual(countFindings(all), {
    ...{ found: 3, fixed: 1, refused: 1, open: 1, secrets: 0, toRead: 0 },
    ...{ fixedBugs: 0, fixedTests: 0, fixedImprovements: 0 },
  });
  assert.deepEqual(unansweredIn(all), [all[0]]);
  assert.deepEqual(unansweredIn(all, { anyway: answered }), []);
  const later = finding(3, { at: "2026-01-04T00:00:00.000Z" });
  assert.deepEqual(unansweredIn([...all, later], { anyway: answered }), [
    later,
  ]);
});

test("A secret stays open after its fix, until the owner replaced it", () => {
  const secret = finding(0, { ...fixed, secret: true });
  assert.match(secretNote(countFindings([secret]))!, /Replace it/);
  const replaced = { ...secret, replacedAt: answered };
  assert.equal(secretNote(countFindings([replaced])), undefined);
});

test("The summary makes no link of what a finding says, and names no bot", () => {
  const text = reviewSummary([
    finding(0, { ...fixed, text: "Ask @someone about #12." }),
    finding(1, {
      ...{ answer: { ...refused.answer, reason: "See ```` here" } },
      text: "![x](https://example.com/x.png)",
      botId: uuid(2),
    }),
    finding(2, { line: undefined }),
    finding(3, { ...fixed, secret: true, text: "A token in the settings." }),
  ]);
  const lines = text.split("\n");
  assert.equal(lines[0], "`````text");
  assert.equal(lines.at(-1), "`````");
  assert.equal(
    lines[1],
    "Reviewed before this pull request. 4 findings: 2 fixed, 1 refused, 1 not answered.",
  );
  assert.match(lines[2], /^- fix in src\/a\.ts:3\. !\[x\].* Refused: See/);
  assert.match(lines[3], /^- fix in src\/a\.ts\. .* Not answered\.$/);
  // Only those that were not fixed have a line, and the fence ends the text.
  assert.equal(lines.length, 5);
  assert.doesNotMatch(text, /A token in the settings|00000000-0000/);
  assert.match(
    reviewSummary([finding(0, { ...refused, secret: true, text: "A token." })]),
    /- A secret, which was replaced\. Refused\.\n/,
  );
  assert.match(reviewSummary([]), /pull request\. No finding\./);
  // The text can be gone.
  assert.match(
    reviewSummary([
      finding(0, { file: undefined, line: undefined, text: undefined }),
    ]),
    /- fix\. Not answered\./,
  );
});

test("The summary names the part of a finding, also when its text is gone", () => {
  const parted = { type: "refactor", part: "simplicity" } as const;
  const gone = { file: undefined, line: undefined, text: undefined };
  const lines = reviewSummary([
    finding(0, parted),
    finding(1, { ...parted, ...gone }),
  ]).split("\n");
  assert.match(lines[2], /^- refactor \(simplicity\) in src\/a\.ts:3\. /);
  assert.equal(lines[3], "- refactor (simplicity). Not answered.");
});

test("The summary shortens long texts before it leaves a finding out", () => {
  const long = (n: number) =>
    finding(n, {
      text: `Problem ${n}. ` + "a".repeat(480),
      answer: { ...refused.answer, reason: `Reason ${n}. ` + "b".repeat(480) },
    });
  const several = (count: number) =>
    reviewSummary(Array.from({ length: count }, (_, n) => long(n)));
  // These fit as they are.
  assert.doesNotMatch(several(2), /…/);
  for (const count of [3, 8, 12]) {
    const text = several(count);
    for (let n = 0; n < count; n++)
      assert.match(text, new RegExp(`Problem ${n}\\. .*Reason ${n}\\. `));
    assert.doesNotMatch(text, /more/);
  }
  assert.match(several(100), /\n- And \d+ more, only in Ducky\.\n/);
});

test("The task says where its review is until its pull request is open", () => {
  const next = steps([bot(2, "reviewer")]);
  const show = (extra: Partial<Run>, counts = countFindings([])) =>
    showRun(
      {
        ...{ id: uuid(9), projectId: project.id, title: "Task", next },
        ...{ createdAt: answered, state: { kind: "waiting", step: "review" } },
        ...extra,
      } as Run,
      () => false,
      counts,
    );
  const run = show({});
  assert.deepEqual(
    run.steps.map((s) => s.id),
    ["code", "commit", "review", "fix", "open"],
  );
  assert.ok(isReviewedHere(run));
  assert.deepEqual(runLabel(run), {
    tone: "running",
    ...{ label: "In review on this Mac", detail: "Reviewing." },
  });
  assert.equal(stepState(run, "commit"), "done");
  assert.equal(stepState(run, "open"), "next");
  const opening = show({ state: { kind: "waiting", step: "open" } });
  assert.ok(isReviewedHere(opening));
  assert.deepEqual(runLabel(opening), {
    tone: "running",
    label: "In review on this Mac",
    detail: "Opening the pull request.",
  });
  // The click of the owner is what it waits for then.
  const click = show({
    state: {
      kind: "waiting",
      step: "open",
      you: true,
      note: "Choose Open PR.",
    },
  });
  assert.deepEqual(runLabel(click), {
    ...{ tone: "waiting", label: "Waits for you", detail: "Choose Open PR." },
  });
  assert.ok(
    !isReviewedHere(show({ state: { kind: "waiting", step: "code" } })),
  );
  const pull = {
    number: 13,
    url: "https://github.com/Example/App/pull/13",
  };
  const early = show({ pull });
  assert.ok(!isReviewedHere(early));
  assert.equal(runLabel(early).label, "Reviewing #13");
  assert.equal(stepState(early, "open"), "done");
  const committing = show({ state: { kind: "waiting", step: "commit" } });
  assert.equal(stepState(committing, "review"), "next");
  // Nobody fixes the findings in this project, so that step is not in the list.
  const alone = show({
    next: { ...next, fix: undefined },
    state: { kind: "waiting", step: "fix", you: true },
  });
  assert.deepEqual(
    alone.steps.map((s) => [s.id, stepState(alone, s.id)]),
    [
      ["code", "done"],
      ["commit", "done"],
      ["review", "done"],
      ["open", "next"],
    ],
  );
  assert.equal(startsNext(committing), "review");
  // It needs the owner once an answer is missing.
  const send = { requestId: uuid(60), at: answered, commit: sha("a") };
  const asking = show(
    {
      state: { kind: "waiting", step: "fix", you: true, note: "Look." },
      local: { sends: [{ ...send, findings: [finding(0).id] }] },
    },
    countFindings([finding(0)]),
  );
  assert.equal(asking.local!.unanswered, true);
  assert.equal(asking.steps.find((s) => s.id === "fix")!.requestId, uuid(60));
  assert.equal(runLabel(asking).label, "Waits for you");
  assert.deepEqual(shownLocal.parse(asking.local), asking.local);
});

test("In Ducky, a review of the interface sends its answer also when nothing visible changed", () => {
  const [{ prompt: text }] = steps([bot(2, "interface-reviewer")]).review!;
  assert.match(text, /If nothing is visible, start and report nothing/);
  // Ducky waits for an empty list, and "post" means "send to Ducky" there.
  assert.match(text, /"post" means "send to Ducky"/);
  assert.match(text, /Without a finding, send `\{"findings":\[\]\}`/);
  assert.doesNotMatch(text, /post nothing/);
});

test("In Ducky, a review of the app by hand says which part it did not see", () => {
  // In a workflow, its report says it.
  const said = (profile: ProfileId, byHand = true) =>
    reviewRules(
      { profile, prNumber: 7, revision: "a".repeat(40) },
      ...([undefined, byHand] as const),
    )
      .split("\n")
      .find((line) => line.includes('"note"'));
  assert.equal(
    said("interface-reviewer"),
    'If a changed screen was not seen, also if the app does not start, add `"note"`: which and why, in one sentence.',
  );
  assert.equal(
    said("tester"),
    'If criteria were not tested, also because the product does not start, add `"note"`: how many and why, in one sentence.',
  );
  assert.equal(said("interface-reviewer", false), undefined);
});

const held = finding(8, {
  ...{ kind: "improvement", toRead: true, text: "The name is long." },
  proof: { way: "code", how: "Read the name.", result: "It has 40 letters." },
});

test("An improvement that nobody asked for waits for no answer", () => {
  const asked = { ...held, askedAt: answered };
  assert.deepEqual(unansweredIn([held]), []);
  assert.deepEqual(unansweredIn([asked]), [asked]);
  // The owner went on before they asked for it.
  assert.deepEqual(unansweredIn([asked], { anyway: finding(0).at }), [asked]);
  const counts = countFindings([held, asked, finding(0, fixed)]);
  assert.deepEqual([counts.open, counts.toRead, counts.fixed], [1, 1, 1]);
});

test("The summary names what is left to read, and has no proof", () => {
  const text = reviewSummary([finding(0, { ...fixed, kind: "bug" }), held]);
  assert.match(text, /1 improvement left to read/);
  assert.match(text, /The name is long\. Improvement, not asked for\./);
  assert.doesNotMatch(text, /Read the name|40 letters/);
});
