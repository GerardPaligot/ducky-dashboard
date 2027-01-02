import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { commands } from "./commands.ts";

// Write here who can use a new command. A bot must never get one that is for the owner.
test("Each command says who can use it", () => {
  assert.deepEqual(
    Object.fromEntries(
      commands.map(({ kind, local, name }) => [
        name,
        local ? `${kind}, here` : kind,
      ]),
    ),
    {
      ...{ status: "reads", needs: "reads", tasks: "reads", task: "reads" },
      ...{ open: "reads", help: "reads", version: "reads" },
      ask: "job",
      ...{ event: "owner", pair: "owner", start: "owner", message: "owner" },
      ...{ stop: "owner", resume: "owner", retry: "owner", check: "owner" },
      ...{ answer: "owner", approve: "owner", refuse: "owner", plan: "owner" },
      ...{ pause: "owner", continue: "owner", do: "owner" },
      ...{ merge: "owner", complete: "owner", clean: "owner" },
      ...{ settings: "owner", project: "owner", bot: "owner", team: "owner" },
      ...{ computer: "owner", device: "owner", account: "owner" },
      ...{ list: "owner", learned: "owner", update: "owner", set: "owner" },
      ...{ setup: "owner", run: "owner", show: "owner" },
      ...{ join: "owner, here", leave: "owner, here" },
      dashboard: "owner, here",
    },
  );
});
