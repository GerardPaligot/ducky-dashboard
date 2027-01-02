// What the owner has to read before a start. The form shows it, and the command before its code.
import { codeName, toolNames, toolOf } from "../services/index.ts";
import { evaluatesIdea } from "./evaluations.ts";
import { type Commenter } from "./schema/comments.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { type Agent } from "./schema/agents.ts";
import {
  orchestratorNames,
  type OrchestratorId,
  type ToolRef,
} from "./schema/tools.ts";
import { toolName } from "./tool-names.ts";

export const feedback = `The agent reads the latest PR comments and applies valid fixes. It can push to the PR branch only if verification passes. Then it can answer and resolve robot comments with your ${codeName()} account. It never answers a person.`;

// Who can read what Ducky posts, in the sentence that says who posts.
export const readersInShort: Record<Commenter["audience"], string> = {
  public: "everyone can read them",
  internal:
    "everyone in the enterprise that owns this repository can read them",
  private: "only people with access to this repository can read them",
};

export const startNotes = ({
  evaluated,
  profile,
  shared,
}: {
  profile?: ProfileId;
  // Other agents work in the same worktree.
  shared: boolean;
  // Its task is an idea that was evaluated.
  evaluated?: boolean;
}) => [
  ...(shared
    ? [
        `Until this agent finishes, do not message the other agents of this worktree in ${toolNames("or")}. Ducky cannot prevent it.`,
      ]
    : []),
  ...(profile === "review-fixer" ? [feedback] : []),
  ...(profile === "docs-updater"
    ? [
        "The agent changes only documentation. It can push to the PR branch only if verification passes. If nothing has to change, it says so.",
      ]
    : []),
  ...(evaluatesIdea(profile)
    ? [
        "It tests if the idea is worth it, for 30 minutes at most and only with test data, and changes no code and no task.",
      ]
    : []),
  ...(evaluated
    ? ["Your teammate gets the answer of the evaluation of this idea."]
    : []),
];

// `work` is what its team continues, such as a repair.
export const leftOutNote = (bots: { name: string }[], work = "task") =>
  `${new Intl.ListFormat("en").format(bots.map((b) => b.name))} ${bots.length > 1 ? "are" : "is"} left out, because this ${work} has no design.`;

// For an agent of such a tool that Ducky sent no work to.
export const mayUseActive = (tool: OrchestratorId) =>
  `${orchestratorNames[tool]} may use its active account.`;

// For a tool with one active account.
export const alsoActive = (ref: ToolRef) =>
  `${orchestratorNames[ref.orchestrator]} also uses this account for the next ${toolName(ref)} agents that you start there by hand.`;

// The account of an agent that exists and gets the work.
export function accountNote(agent: Pick<Agent, "account"> & ToolRef) {
  const { account, orchestrator } = agent;
  if (!toolOf(orchestrator).activeAccount) return;
  return account
    ? alsoActive(agent)
    : `Ducky does not know the account of this agent. ${mayUseActive(orchestrator)}`;
}
