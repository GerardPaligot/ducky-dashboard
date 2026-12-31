import { type ComputerId } from "../../shared/places.ts";
import { type Agent } from "../../shared/schema/agents.ts";

// What a tool shows.

export interface Inventory {
  // `handle` is the tool's own id and never reaches the browser.
  projects: { root: string; name: string; handle: string; git: boolean }[];
  workspaces: { path: string; root: string; name: string; handle: string }[];
  agents: InventoryAgent[];
  // The tool did not answer now, so this is what it said before.
  older?: boolean;
  // This Mac does not have the tool, and everything here is from other computers.
  missing?: true;
  // The other computers that did not answer. `at` is when they said what is here about them.
  away?: Away[];
  // The workspaces of projects that have the same name, so their owner is not known.
  ambiguous?: string[];
  // Every folder an agent works in that `agents` may not show.
  busy: Busy[];
}

export type Away = {
  computer: ComputerId;
  at?: string;
  reason: string;
  // It is only late. With `at`, its last agents are among the others.
  slow?: true;
};

// A folder where an agent works. Without an ID, the tool cannot tell which one.
export type Busy = { path: string; agentId?: string };

export type InventoryAgent = Pick<
  Agent,
  | "id"
  | "title"
  | "provider"
  | "updatedAt"
  | "status"
  | "unread"
  | "url"
  | "launchId"
  | "taskId"
  | "account"
  | "unknownTool"
  // No tool knows these. `server/chats.ts` and `server/talks.ts` add them.
  | "chat"
  | "talk"
  | "hears"
> & {
  path: string;
  cwd: string;
  reusable: boolean;
  // Only the work of another agent in its folder keeps it from being reusable.
  crowded?: true;
  // Only for the conversation of a project: its tool can send it a message now.
  hears?: boolean;
  // The title without a number that the tool may have cut in half.
  parsableTitle: string;
};
