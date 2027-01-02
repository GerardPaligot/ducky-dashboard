import {
  type Access,
  type BlockKey,
  type ChoiceKey,
  type CompareKey,
  type DesignKey,
  type CheckKey,
  type FixKey,
  type JudgeKey,
  type Lead,
  type ReviewKey,
  type SplitKey,
  type TalkKey,
} from "./access.ts";
import { type Context } from "./context.ts";

// What Ducky answers, as JSON.
export type Answer = { status: number; body: unknown };

// An image, instead of JSON.
export type Picture = {
  type: string;
  content: Buffer;
  // The part of it that stays the same while nothing changed.
  lasting?: string;
};

export const ok = (body: unknown = { ok: true }): Answer => ({
  status: 200,
  body,
});

export const refuse = (status: number, error: string): Answer => ({
  status,
  body: { error },
});

// For an agent whose key ended while it asked.
export const over = () =>
  refuse(401, "This work is over, so its answer changes nothing. Stop here.");

// Why an answer is a refusal.
export const errorIn = ({ body }: Answer) => (body as { error?: string }).error;

// A request that `access.ts` let through.
export interface Call {
  // The parts that the path names, such as ":id", still encoded.
  params: Record<string, string>;
  query: URLSearchParams;
  // The JSON of a change. Its route checks it.
  value: unknown;
  // The paired device. Absent on this Mac.
  device?: { id: string; token: string };
  // The conversation that asks. Only for its own route.
  lead?: Lead;
  // The final check whose agent asks. Only for its own route.
  check?: CheckKey;
  // The ID of what the agent that asks learns. Only for its own route.
  lesson?: string;
  // The proposal about principles, or the launch of a test of them, whose agent asks. Only for
  // its own route.
  compass?: string;
  // The look of the Gardener whose agent asks. Only for its own route.
  garden?: string;
  // The blocked agent that the caller looks at. Only for its own route.
  block?: BlockKey;
  // The question about the reviewers that the caller answers. Only for its own route.
  choice?: ChoiceKey;
  // The design that the caller reads. Only for its own route.
  design?: DesignKey;
  // The conversation of a task that asks. Only for its own routes.
  talk?: TalkKey;
  // The review that the caller sends. Only for its own route.
  review?: ReviewKey;
  // The findings that the caller answers. Only for its own route.
  fix?: FixKey;
  // The launch whose bot asks for the name of its branch. Only for its own route.
  name?: string;
  // The launch of the agent that says how its task ended. Only for its own route.
  end?: string;
  // The check of a result whose agent asks. Only for its own route.
  judge?: JudgeKey;
  // The findings that the caller compares. Only for its own route.
  compare?: CompareKey;
  // The split that the caller prepares. Only for its own route.
  split?: SplitKey;
  // The question about the bots of the owner that the caller answers. Only for its own route.
  starter?: string;
  userAgent?: string;
  // Keeps the caller signed in with this token.
  remember(token: string): void;
  // What to say when the route throws. Set it to say more than the usual.
  failure?: string;
}

export interface Route {
  method: "GET" | "POST";
  path: string;
  // Without it, the strict rules apply: a paired device or this Mac, and the
  // page token for a change.
  access?: Access;
  // Ducky refuses the other changes while it waits to restart for an update.
  duringUpdate?: boolean;
  // What a change makes wrong, when what it names does not tell. See `touched.ts`.
  touches?: "ducky" | "everything";
  // It changes nothing, and is a POST only because of its size.
  reads?: true;
  // A bot with the command cannot read it. The page and a paired device can.
  owned?: true;
  answer(call: Call): Answer | Picture | Promise<Answer | Picture>;
}

// The routes of one feature.
export type Routes = (ducky: Context) => Route[];
