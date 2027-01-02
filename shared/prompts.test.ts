import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { asCurl } from "../before/prompts.ts";
import { setWays } from "../services/ways.ts";
import { runNothing } from "./final.ts";
import { earlier } from "../server/storage/harnesses.ts";
import { setHarnesses, skillIn } from "./harness.ts";
import { buildSteps } from "./methods/build.ts";
import { asBefore } from "./project-first.ts";
import { promptLimit } from "./schema/launch.ts";
import { teamId } from "./schema/team.ts";
import { folderRepository } from "../services/none/index.ts";
import { defaultFormat } from "./designs.ts";
import { answerPrompt } from "./blocked.ts";
import { bothNames } from "./branches.ts";
import { fillEarly } from "./early.ts";
import { commitPrompt, fixRules, reviewRules } from "./local.ts";
import { lists, messages, rareMessages } from "./prompts.fixture.ts";

// What every installation used before the launcher was a setting.
setWays({ asana: { kind: "launcher", skill: "asana-cli" } });

// What every installation used before the harness was a setting.
setHarnesses(() => ({ harnesses: [{ place: teamId, harness: earlier }] }));

// The messages of each use, in every place where it can start, as they were before a bot
// had a kind. To change a prompt on purpose, put the new value that the failure shows.
const before: Record<string, string> = {
  architect: "1f84d8f28a60c451",
  "architecture-reviewer": "144630596464ae92",
  auto: "4fed1a13e281c92e",
  challenger: "0dc4eb0f2a2225cf",
  "ci-fixer": "513436410502bb56",
  "conflict-fixer": "2661f2cf1f34764f",
  custom: "ece999da9807b661",
  "final-checker": "86b76d00427c13e0",
  "final-fixer": "9ba1c1375b321cc9",
  "findings-fixer": "0f23c738a6873be7",
  investigator: "43c5a74ef22df23a",
  opinion: "405c845dba278927",
  "perf-improver": "3490a1cda5cf5390",
  "perf-reviewer": "5a2b7ad456819e0f",
  "project-chat": "3b1af1a0b0320314",
  "project-lead": "6b6cecd2ca889586",
  publish: "1f774f089564a47d",
  "review-fixer": "cde0e49989968871",
  reviewer: "55ef547a4155d4db",
  simplifier: "db16f562ad964943",
  tester: "d0b13401ba370adc",
};

// The uses that came with the kinds.
const added = {
  "code-simplifier": "e1b8363632a70444",
  "docs-reviewer": "0c1a5d03c49ceefd",
  "docs-updater": "dd8feb342eec1353",
  "docs-writer": "d8c0f446358d8210",
};

// The uses that unblock an agent of a plan.
const unblocking = {
  "block-checker": "9b6f04299caa87b7",
  "block-fixer": "95f3c9f9b3dfc2c3",
};

// The conversation of a task, where the final checks, the looks and the checks of a result
// are messages.
const talking = {
  "task-lead": "d2dbf92908c0a992",
  "result-checker": "0e16aaa78777b79f",
};

// The message about a design, in the same conversation.
const approving = { "design-checker": "d6e01dbdac72aae3" };

// The use that learns from the reviews.
const learning = { "lesson-finder": "57945a62533758b2" };

// The use that looks for what to clean. Ducky adds its method at the start.
const cleaning = { "cleanup-finder": "c51b45ddecf1e855" };

// The uses that came with the Guardian.
const guarding = {
  "security-finder": "657856902863bc85",
  "security-fixer": "89930c179ceeb10c",
  "security-reviewer": "c5a8a3f02f3b2c78",
};

// The use that came with the Designer.
const looking = { "interface-reviewer": "6da8a2028b577975" };

// The second use of the Tester.
const breaking = { "test-checker": "bc7fea2ff05ba3fb" };

// The second use of the Challenger on a task.
const evaluating = { "idea-evaluator": "10692774109f7d2a" };

// The uses for the principles and the goals of a project. Ducky adds their method at the start.
const choosing = {
  "compass-finder": "18dc76e24cdae365",
  "compass-tester": "e8b4c34825087064",
  "compass-writer": "9cf8eeb6ff924db4",
};

// The uses that read a big task and split it.
const splitting = {
  "task-researcher": "113da4b07ff16dd7",
  "task-splitter": "bf7aa72703313981",
};

// The uses of the bots with a job of the owner. Ducky adds the job, or the question.
const owning = {
  "own-reader": "b832e08dca3e407a",
  "own-writer": "6aa046c5dbc59c51",
  "start-chooser": "61ee0c3da6508d91",
};

// Without what the order of the project added since, and with `curl` in the place of the
// command, as a version from before the dashboard writes it.
const asItWas = ([name, text]: [string, string]) => [
  name,
  asCurl(asBefore(text)),
];

test("The prompt of each use stays as the owner knows it", () => {
  const uses: Record<string, unknown[]> = {};
  for (const message of messages())
    (uses[message[0].split(",")[0]] ??= []).push(asItWas(message));
  const digests = Object.fromEntries(
    Object.entries(uses).map(([use, texts]) => [
      use,
      createHash("sha256")
        .update(JSON.stringify(texts))
        .digest("hex")
        .slice(0, 16),
    ]),
  );
  assert.deepEqual(digests, {
    ...{ ...before, ...added, ...unblocking, ...talking, ...learning },
    ...{ ...guarding, ...approving, ...looking, ...breaking, ...choosing },
    ...{ ...evaluating, ...cleaning, ...splitting, ...owning },
  });
});

const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

// Everything that an agent reads, by the list of the project, as it was before each
// service had its own folder, with the uses that came since, without `choosing`,
// `splitting` and `owning`.
const everything = {
  "GitHub Issues": "904875b65f10cea7",
  "Asana project": "ee3f4f1e1caf36c4",
  "Asana parent task": "91245b9c44d9a593",
};

test("Every message stays the same for each kind of task list", () => {
  assert.deepEqual(
    Object.fromEntries(
      lists.map((list) => [
        list.name,
        digest(
          [...messages(list), ...rareMessages(list)]
            .filter(
              ([name]) =>
                !(
                  name.split(",")[0] in { ...choosing, ...splitting, ...owning }
                ),
            )
            .map(asItWas),
        ),
      ]),
    ),
    everything,
  );
});

// The same messages for Claude, whose skills start with another mark.
test("Every message stays the same for Claude and for Codex", () => {
  const known = [...messages(lists[0], "claude")].filter(
    ([name]) => !(name.split(",")[0] in { ...splitting, ...owning }),
  );
  const forCodex = [...messages(lists[0], "codex")].filter(
    ([name]) => !(name.split(",")[0] in owning),
  );
  assert.equal(digest(known.map(asItWas)), "6d513605ec2bacad");
  assert.equal(digest(forCodex.map(asItWas)), "07729c775ffda484");
});

// The same for each use that starts with a skill, for both tools that have skills, with and
// without a code service.
test("The uses with a skill keep their messages for both tools", () => {
  const digests: Record<string, string> = {};
  for (const provider of ["claude", "codex"] as const)
    for (const repository of ["example/app", folderRepository("/app")]) {
      const all = [
        ...messages(lists[0], provider, undefined, { repository }),
      ].filter(([name]) =>
        /^(auto|architect|challenger|perf-improver), /.test(name),
      );
      const where = `${provider}, ${repository === "example/app" ? "code" : "no code"}`;
      digests[where] = digest(all.map(asItWas));
      const designs = all.filter(([name]) =>
        /^(auto|perf-improver), (follow|without)$/.test(name),
      );
      assert.equal(designs.length, 4);
      digests[where + ", designs"] = digest(designs.map(asItWas));
    }
  assert.deepEqual(digests, {
    "claude, code": "25439e0ce987d57e",
    "claude, code, designs": "2a371dba5aa5f5c3",
    "claude, no code": "3e9b87a1836fa413",
    "claude, no code, designs": "4b1e9e4d2c4b018d",
    "codex, code": "d390678b653cdf1f",
    "codex, code, designs": "af4b86a2dcaf8cc7",
    "codex, no code": "fbd58b15e01f07f7",
    "codex, no code, designs": "40eea3a352dd07be",
  });
});

// The uses that only read what others did.
const deciding = ["design-checker", "final-checker", "result-checker"];

test("Who decides about work or a design is never asked to run something", () => {
  const seen = new Set<string>();
  for (const list of lists)
    for (const [name, text] of [...messages(list), ...rareMessages(list)]) {
      const [use, place] = name.split(", ");
      // Each one is a message in the conversation of its task, so it never starts alone in a
      // worktree of other agents, or outside a project.
      if (!deciding.includes(use) || /^(global|shared)$/.test(place)) continue;
      seen.add(use);
      assert.ok(text.includes(runNothing), name);
      assert.doesNotMatch(
        text.replace(runNothing, ""),
        /run (a|the|your) (test|check|build)|temporary copy|believe no report|to run something, use/i,
        name,
      );
    }
  assert.equal(seen.size, deciding.length);
});

test("An agent on another computer reads the same prompt, about its own computer", () => {
  const computer = "computer-1a2b3c4d";
  const there = (text: string) => text.replaceAll("this Mac", "this computer");
  for (const repository of ["example/app", folderRepository("/app")]) {
    const near = messages(undefined, undefined, "robot/topic", { repository });
    const far = messages(undefined, undefined, "robot/topic", {
      ...{ computer, repository },
    });
    let changed = 0;
    for (const [name, prompt] of near) {
      assert.equal(far.get(name), there(prompt), name);
      if (there(prompt) !== prompt) changed += 1;
    }
    assert.ok(changed > 20, String(changed));
  }
  const folder = folderRepository("/app");
  const at = { revision: "a".repeat(40), taskId: "42" };
  const early = { from: [], start: "the code of another task" };
  const texts = (computer?: string) => [
    ...[true, false].map((stays) => commitPrompt("a", "b", stays, computer)),
    fixRules({ ...at, computer }, "a", folder),
    reviewRules({ ...at, computer, profile: "reviewer" }, folder),
    bothNames("a", "b", computer),
    answerPrompt({ by: "you", text: "Yes." }, { computer, stays: true }),
  ];
  assert.deepEqual(texts(computer), texts().map(there));
  assert.ok(texts().every((text) => text.includes("this Mac")));
  const [near, far] = [undefined, computer].map((computer) => {
    const all = messages(undefined, undefined, undefined, {
      ...{ computer, repository: folder },
    });
    return fillEarly(all.get("auto, task")!, early, folder, computer);
  });
  assert.match(near, /starts at the code of another task/);
  assert.match(far, /starts at the code of another task/);
});

// The uses that can start with a skill.
const skilled = /^(auto|architect|challenger|own-writer|perf-improver), /;

// The same uses without a plugin, as every new installation has them.
test("The uses without a skill keep the instructions of Ducky", (t) => {
  const old = messages();
  t.after(() =>
    setHarnesses(() => ({ harnesses: [{ place: teamId, harness: earlier }] })),
  );
  setHarnesses(() => ({}));
  const all = messages();
  const digests: Record<string, string> = {};
  for (const use of ["architect", "auto", "challenger", "perf-improver"])
    digests[use] = digest(
      [...all].filter(([n]) => n.startsWith(use + ",")).map(asItWas),
    );
  assert.deepEqual(digests, {
    architect: "3fd5046e70e7ba05",
    auto: "15e2efd1836daa3b",
    challenger: "d4910afab542221c",
    "perf-improver": "799f193bf5134df7",
  });
  for (const [name, text] of all) {
    if (!skilled.test(name)) {
      assert.equal(text, old.get(name), name);
      continue;
    }
    // Every tool reads the same, because none starts a skill.
    assert.equal(messages(lists[0], "claude").get(name), text, name);
    assert.equal(skillIn(text), undefined, name);
    const [use, place] = name.split(", ");
    // The rules of a bot of the owner name the skills of its project.
    if (use !== "own-writer")
      assert.doesNotMatch(asBefore(text), /\bskill\b/, name);
    assert.equal(
      text.includes(buildSteps()),
      ["auto", "own-writer"].includes(use) && place !== "follow",
      name,
    );
  }
  const follow = all.get("auto, follow")!;
  assert.ok(follow.includes(buildSteps(true)));
  // An own method says how to work on a repair and on the rules of the reviews.
  const how = "Work in this order:";
  assert.ok(!rareMessages().get("repair")!.includes(how));
  // Each one is short enough for a start, with the usual format and no instructions.
  for (const [name, text] of all) {
    const limit = name.endsWith("global")
      ? promptLimit.global
      : promptLimit.project;
    // The usual format is longer than the one of these messages.
    const more = name.endsWith("write") ? defaultFormat.length : 0;
    assert.ok(text.length + more <= limit, `${name}: ${text.length}`);
  }
});
