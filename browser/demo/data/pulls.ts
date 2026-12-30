import { launchBranch } from "../../../shared/launch.ts";
import { type ShownName } from "../../../shared/schema/branches.ts";
import { type CI, type PR } from "../../../shared/schema/pulls.ts";
import { ago, notes, pullUrl } from "./basics.ts";
import { asanaTasks, githubTasks, titles } from "./tasks.ts";

const builds: [CI, PR["review"], number][] = [
  ["failed", "approved", 2],
  ["passed", "changes", 3],
  ["pending", "requested", 0],
  ["passed", "approved", 0],
  ["pending", "pending", 0],
];

// The launch of the first one. Its bot named the branch as the project asks.
const launch = "30000000-0000-4000-8000-000000000259";
const named = {
  branch: launchBranch(launch),
  remote: "fix/alex/input-focus",
};

export const names: ShownName[] = [
  { launch, local: named.branch, remote: named.remote },
];

export const prs: PR[] = builds.map(([ci, review, unresolved], i) => ({
  number: 8431 - i,
  headRefOid: "a".repeat(40),
  baseRefName: "develop",
  isCrossRepository: false,
  title: titles[i],
  url: pullUrl(8431 - i),
  branch: [
    named.branch,
    "fix/autofill",
    "perf/startup",
    "ui/privacy",
    "feat/downloads",
  ][i],
  remote: i ? undefined : named.remote,
  taskId: asanaTasks[i].id,
  ci,
  review,
  mine: true,
  conflicts: false,
  mergeState: review === "approved" ? "allowed" : "approval",
  unresolved,
  updatedAt: ago([2, 8, 13, 28, 49][i]),
  checks: ["Unit tests", "Detekt", "Build", "Lint", "UI tests"].map(
    (name, n) => ({ name, status: n === 4 ? ci : "passed" }),
  ),
}));
prs.push({
  ...prs[3],
  number: 8426,
  url: pullUrl(8426),
  title: "Test tab restore on API 35",
  branch: "test/tab-restore",
  taskId: undefined,
});
prs.push({
  ...prs[1],
  number: 15,
  url: "https://github.com/" + notes + "/pull/15",
  title: "Merge edits made offline",
  branch: "sync-offline",
  baseRefName: "main",
  taskId: githubTasks[1].id,
  conflicts: true,
  // This repository has no CI.
  ci: undefined,
  checks: [],
  review: "unknown",
  unresolved: 1,
  updatedAt: ago(95),
});
prs.push({
  ...prs[6],
  number: 16,
  url: "https://github.com/" + notes + "/pull/16",
  title: "Write notes as Markdown files",
  branch: "export-markdown",
  taskId: githubTasks[2].id,
  conflicts: false,
  mergeState: "allowed",
  review: "approved",
  unresolved: 0,
  updatedAt: ago(110),
});
prs.push({
  ...prs[3],
  number: 17,
  url: "https://github.com/" + notes + "/pull/17",
  title: "Find text in the open note",
  branch: "search-note",
  baseRefName: "main",
  taskId: githubTasks[4].id,
  unresolved: 2,
  updatedAt: ago(120),
});

prs.push({
  ...prs[7],
  number: 18,
  url: "https://github.com/" + notes + "/pull/18",
  title: "Highlight the words that were found",
  branch: "search-highlight",
  // Only its branch links it, so the other agents of the task are not on it.
  taskId: undefined,
  draft: true,
  review: "pending",
  updatedAt: ago(75),
});

// A stack, newest first as GitHub lists it, then one that nobody touches.
prs.push(
  ...(
    [
      [8425, "Animate the new tab switcher", "tabs/animate", "tabs/grid"],
      [8424, "Show tabs in a grid", "tabs/grid", "tabs/previews"],
      [8423, "Save a preview of each tab", "tabs/previews", "tabs/model"],
      [8422, "Move tabs to a shared model", "tabs/model", "develop"],
      [8421, "Try a shorter address bar", "ui/address-bar", "develop"],
    ] as const
  ).map(([number, title, branch, baseRefName], i): PR => {
    const bottom = number === 8422;
    const quiet = number === 8421;
    return {
      ...prs[4],
      number,
      title,
      url: pullUrl(number),
      branch,
      baseRefName,
      // Two of the stack have a task, each in its own project.
      taskId:
        number === 8424
          ? asanaTasks[5].id
          : number === 8423
            ? asanaTasks[4].id
            : undefined,
      ci: "passed",
      checks: prs[1].checks,
      review: bottom ? "changes" : "pending",
      // The second conflicts with the branch of the first.
      conflicts: bottom || number === 8423,
      draft: quiet || number === 8425,
      updatedAt: ago(quiet ? 12 * 1440 : 130 + i * 20),
    };
  }),
);
