import { chatJobs, chatPrompt } from "./chat.ts";
import { opinionMessage } from "./designs.ts";
import { globalPrompt, launchPrompt } from "./launch.ts";
import { publishPrompt } from "./publish.ts";
import { type LaunchRequest } from "./schema/launch.ts";
import { canPost, profileOf, profiles } from "./schema/profiles.ts";
import { type Unsent } from "./schema/publish.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { withServices } from "./services.ts";

export const work: Unsent = {
  repository: "Example/App",
  branch: "topic",
  base: "develop",
  files: 2,
  draft: false,
};

// Every message that Ducky can send to an agent, by name.
export function messages() {
  const uuid = "11111111-1111-4111-8111-111111111111";
  const revision = "a".repeat(40);
  const url = "https://github.com/example/app/pull/13";
  const project = withServices({
    ...{ id: uuid, name: "App", repository: "example/app", sourceId: "/app" },
    ...{ workspaceId: "/app", workspaceName: "Main" },
    tasks: { tracker: "github" as const },
  });
  const data: Snapshot = {
    ...{ agents: [], errors: {}, issues: [], tasks: [], projects: [project] },
    findings: [{ url, open: [5], requestId: uuid }],
    prs: [
      {
        ...{ number: 13, title: "Title", url, branch: "topic" },
        ...{ baseRefName: "main", headRefOid: revision, review: "unknown" },
      },
    ],
  };
  const all = new Map<string, string>([
    ["publish, new", publishPrompt(work, false)],
    ["publish, draft", publishPrompt({ ...work, taskId: "42" }, true)],
    ["publish, open", publishPrompt({ ...work, prNumber: 13 }, false)],
    ["opinion", opinionMessage("design.md", "opinion.md")],
  ]);
  for (const { id: profile } of profiles) {
    if (chatJobs.includes(profile)) {
      for (const issues of [true, false])
        all.set(
          `${profile}, ${issues ? "issues" : "no issues"}`,
          chatPrompt(
            project,
            { bot: { id: uuid, instructions: "" }, instructions: "" },
            issues,
            profile,
          ),
        );
      continue;
    }
    const base = { profile, provider: "codex" as const, instructions: "" };
    const launch = (more: Partial<LaunchRequest>, undecided?: boolean) =>
      launchPrompt(
        {
          ...{ requestId: uuid, projectId: uuid, orchestrator: "paseo" },
          ...{ ...base, ...more },
        },
        data,
        undecided,
      );
    const pull = { prNumber: 13, revision };
    for (const [place, more] of Object.entries({
      new: {},
      reused: { existingAgentId: "agent" },
      shared: { worktreeId: "/topic" },
    }))
      all.set(`${profile}, ${place}`, launch({ ...pull, ...more }));
    if (canPost(profile)) {
      const comments = { account: "robot", audience: "public" } as const;
      all.set(`${profile}, posts`, launch({ ...pull, comments }));
    }
    if (profileOf(profile).shares)
      all.set(`${profile}, undecided`, launch(pull, true));
    if (profileOf(profile).requiresPR) continue;
    all.set(`${profile}, task`, launch({ taskId: "example/app#12" }));
    all.set(
      `${profile}, global`,
      globalPrompt({ ...base, requestId: uuid, orchestrator: "paseo" }),
    );
    for (const design of [
      { kind: "write", format: "Short." },
      { kind: "follow" },
      { kind: "without" },
      { kind: "challenge", version: "a".repeat(64) },
    ] as const)
      all.set(
        `${profile}, ${design.kind}`,
        launch({ taskId: "example/app#12", design }),
      );
  }
  return all;
}
