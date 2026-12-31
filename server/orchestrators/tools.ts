import { type Provider } from "../../shared/schema/tools.ts";
import { NotStarted } from "../refusal.ts";

// A tool that an orchestrator can start now.
export type FoundTool = {
  id: Provider;
  name: string;
  // The orchestrator could not say what this one is, so it is not in the list, and
  // nothing may say that it is gone.
  unread?: true;
};

// Whether a skill is installed. "off" when its plugin is installed but turned off, "noSkill" when
// its plugin is on and does not have it, and "unknown" when nobody can tell for this tool.
export type FoundSkill = "there" | "missing" | "off" | "noSkill" | "unknown";

// The skills that a start needs in an agent tool.
export type SkillsAsked = {
  provider: Provider;
  account?: string;
  // The folder of the project.
  root: string;
  names: string[];
};

// Why a tool has no chat: it only opens in a terminal, its command is too old, or the
// orchestrator misses what runs its chat.
export type NoChat = "terminal" | "old" | "runtime";

// Nothing was started, because this tool has no chat there.
export class WithoutChat extends NotStarted {
  readonly why: NoChat;
  constructor(why: NoChat) {
    // It can work once the tool has a chat, and Ducky holds the start until then.
    super("This tool has no chat there. Nothing was started.", true);
    this.why = why;
  }
}

// An agent started in a terminal, so nobody can read its answer.
export class OpenedTerminal extends Error {
  // Absent when the orchestrator did not say why, so the next start can have a chat.
  readonly why?: NoChat;
  readonly workspaceId?: string;
  constructor(why?: NoChat, workspaceId?: string) {
    super("An agent opened in a terminal");
    this.why = why;
    this.workspaceId = workspaceId;
  }
}
