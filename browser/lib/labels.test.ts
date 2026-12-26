import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { emptyLabel } from "./labels.ts";

test("An empty list names the sources that may miss something", () => {
  const label = (errors: Snapshot["errors"]) =>
    emptyLabel(
      "No matching tasks.",
      { agents: [], tasks: [], prs: [], issues: [], errors },
      "asana",
      "githubTasks",
    );
  assert.equal(label({}), "No matching tasks.");
  assert.equal(label({ github: "Down." }), "No matching tasks.");
  // The list was read, but GitHub has more issues than Ducky reads.
  assert.equal(
    label({ githubTasks: "Only the 200 latest open issues are read." }),
    "Ducky could not read everything from GitHub Issues.",
  );
  assert.equal(
    label({ asana: "Down.", githubTasks: "Down." }),
    "Ducky could not read everything from Asana and GitHub Issues.",
  );
});
