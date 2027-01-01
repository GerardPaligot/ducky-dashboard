// Who is in the small worlds of `forever.fixture.ts`: the project, its bots and its workflow.
import { folder } from "../testing/folder.ts";
import { computerId } from "../shared/places.ts";
import { kindFor } from "../shared/schema/kinds.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { withServices } from "../shared/services.ts";
import { firstWorkflow } from "../shared/workflows-bots.ts";
import { folderRepository } from "../services/none/index.ts";

export const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const minute = 60_000;

// What a kind of workflow has. Everything that it does not name is off.
export type Kind = {
  name: string;
  reviewers?: 1 | 2;
  // Nobody asks for the pull request.
  opensByHand?: true;
  fix?: "author" | "bot" | "nobody";
  conflicts?: "author" | "bot";
  // Who merges after the final check.
  final?: "you" | "lead";
  // The Chief of Staff answers the blocked agents, at once or after the owner.
  answers?: true | "later";
  // A rule skips the last reviewer.
  rule?: true;
  // The Chief of Staff chooses the reviewers, and a fix changes another file.
  chooses?: true;
  // The project corrects only the bugs, and a review can find improvements.
  improves?: true;
  // The bots review in Ducky. With "stays", the project has no code service.
  local?: "opens" | "stays";
  // It started from the code of an earlier step.
  early?: true;
  // The code service never confirms a merge that Ducky asks for.
  loses?: true;
  // The last reviewer runs the product, so it always works in a folder of its own.
  slow?: true;
  // It runs on another computer, which can stop answering.
  elsewhere?: true;
};

export const computer = computerId.parse("computer-1a2b3c4d");

export const root = folder("app");
export const tree = folder("tree");
export const projectId = uuid(100);

const linked = (repository: string): DuckyProject =>
  withServices({
    ...{ id: projectId, name: "App", repository },
    ...{ sourceId: root, workspaceId: root, workspaceName: "Main" },
    tasks: { tracker: "github" },
  });
export const onGitHub = linked("example/app");
export const here = linked(folderRepository(root));

const bot = (n: number, use: ProfileId): Bot => ({
  ...{ id: uuid(n), sourceId: root, name: "Bot " + n, picture: "cat" },
  kind: kindFor(use),
  settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
  ...{ instructions: "Be brief.", comments: use === "reviewer" },
});
const team = [
  ...[bot(1, "auto"), bot(2, "reviewer"), bot(3, "review-fixer")],
  ...[bot(4, "conflict-fixer"), bot(5, "reviewer"), bot(6, "ci-fixer")],
];
const slowTeam = team.map((b) => (b.id === uuid(5) ? bot(5, "tester") : b));
export const chief = bot(30, "project-lead");

export const botsOf = ({ answers, chooses, final, slow }: Kind) => [
  ...(slow ? slowTeam : team),
  ...(final || answers || chooses ? [chief] : []),
];

export const workflowOf = (kind: Kind): Workflow => ({
  ...{ ...firstWorkflow(root), on: true, openPR: !kind.opensByHand },
  review: kind.reviewers && [uuid(2), uuid(5)].slice(0, kind.reviewers),
  fix:
    kind.fix === "nobody" ? undefined : kind.fix === "bot" ? uuid(3) : "author",
  conflicts: kind.conflicts === "bot" ? uuid(4) : kind.conflicts,
  ...(kind.final && { final: chief.id, ci: uuid(6) }),
});

// The answers of the stores are texts, so what is undefined is not there.
export function clean<T>(value: T): T {
  if (Array.isArray(value)) return value.map(clean) as T;
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, v]) =>
      v === undefined ? [] : [[key, clean(v)]],
    ),
  ) as T;
}
