import "./fixture.ts";
import { realGit } from "./git.ts";
import { folder } from "./prepared.fixture.ts";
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
  readCommenter: async () => ({
    account: "sample-owner",
    audience: "public",
  }),
  sendPush: async () => true,
  git: {
    ...realGit,
    fetchCommit: async () => {
      throw Error("This test did not say what origin has.");
    },
  },
  orchestrators: [],
  home: folder("home"),
};
