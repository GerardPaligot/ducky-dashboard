import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setWays } from "../services/ways.ts";
import { runNothing } from "./final.ts";
import { folderRepository } from "../services/none/index.ts";
import { answerPrompt } from "./blocked.ts";
import { bothNames } from "./branches.ts";
import { fillEarly } from "./early.ts";
import { commitPrompt, fixRules, reviewRules } from "./local.ts";
import { lists, messages, rareMessages } from "./prompts.fixture.ts";

// What every installation used before the launcher was a setting.
setWays({ asana: { kind: "launcher", skill: "asana-cli" } });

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
  "project-lead": "453bf288fb2223b8",
  publish: "e41e88cca9c250b5",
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

test("The prompt of each use stays as the owner knows it", () => {
  const uses: Record<string, unknown[]> = {};
  for (const message of messages())
    (uses[message[0].split(",")[0]] ??= []).push(message);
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
    ...{ ...evaluating, ...cleaning, ...splitting },
  });
});

const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

// Everything that an agent reads, by the list of the project, as it was before each
// service had its own folder, with the uses that came since, without `choosing` and `splitting`.
const everything = {
  "GitHub Issues": "8c6d4049aec4799d",
  "Asana project": "64135e3d6fc2dd13",
  "Asana parent task": "a4013af7d063979e",
};

test("Every message stays the same for each kind of task list", () => {
  assert.deepEqual(
    Object.fromEntries(
      lists.map((list) => [
        list.name,
        digest(
          [...messages(list), ...rareMessages(list)].filter(
            ([name]) => !(name.split(",")[0] in { ...choosing, ...splitting }),
          ),
        ),
      ]),
    ),
    everything,
  );
});

// The same messages for Claude, whose skills start with another mark.
test("Every message stays the same for Claude", () => {
  const known = [...messages(lists[0], "claude")].filter(
    ([name]) => !(name.split(",")[0] in splitting),
  );
  assert.equal(digest(known), "3d0475582d3bac91");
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
