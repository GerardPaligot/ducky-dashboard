import { type Cases } from "../cases.fixture.ts";
import { owner, repository, sampleHub } from "./hub.fixture.ts";

const { run, state } = sampleHub();
const branch = "topic";
const head = "c".repeat(40);
state.changes.push({
  ...{ number: 7, title: "Change", text: "", author: owner, branch, head },
  ...{ base: "main", state: "OPEN", ci: "passed" },
});

export const cases: Cases = {
  tasks: {
    home: { repository, tasks: { tracker: "sample" } },
    id: repository + "/1",
    url: "https://sample.test/example/app/tasks/1",
    missing: repository + "/99",
    read: run,
  },
  code: {
    ...{ remote: "git@sample.test:example/app.git", repository },
    ...{ number: 7, branch, head, read: run },
  },
};
