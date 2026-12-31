import "./fixture.ts";
import { folder } from "../testing/folder.ts";
import { diskHere } from "./computers/disk.ts";
import { memory } from "./repositories.fixture.ts";
import { type Services } from "./services.ts";
import { sourcesOf } from "./sources/sources.fixture.ts";

// Services for tests. Spread them first, then add what the test uses. A read
// that is not here and not in the test rejects.
export const fakeServices: Services = {
  ...sourcesOf(async () => {
    throw Error("This test did not say what GitHub or Asana answers.");
  }),
  arrived: async () => false,
  forgetTasks: () => {},
  // Most tests are about the tasks of the project.
  readOrigin: async () => "inside",
  readPRState: async () => "OPEN",
  readMerge: async () => ({
    title: "",
    state: "OPEN",
    base: "develop",
  }),
  readBranchPRs: async () => [],
  readOutcomes: (_repository, wanted) =>
    new Map(wanted.map((item) => [item, Promise.resolve([])])),
  readPublished: async () => ({
    heads: new Map(),
    branches: new Map(),
    pushed: new Set<string>(),
  }),
  readBranch: async () => ({ pushed: true }),
  readFindings: async () => ({ head: "", threads: [] }),
  readMergedTimes: async () => [],
  readAftermath: async (_, from) => ({
    ...{ merges: [], reverts: [], breaks: [], passed: [], from },
    to: new Date().toISOString(),
  }),
  readStarts: async () => [],
  readEnded: async () => [],
  readPersonComments: async () => [],
  readCommenter: async () => ({
    account: "sample-owner",
    audience: "public",
  }),
  readOwner: async (repository) => ({
    ...{ account: "sample-owner", owner: repository.split("/")[0] },
    audience: "private",
  }),
  sendPush: async () => true,
  openFolder: async () => {},
  disk: diskHere,
  git: memory.git,
  orchestrators: [],
  home: folder("home"),
};

// The tools of an orchestrator for tests.
export const usualTools = async () => [
  { id: "claude", name: "Claude" },
  { id: "codex", name: "Codex" },
];
