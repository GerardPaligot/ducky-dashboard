// How the command says which agent runs it. The service decides with it, in
// `server/caller-rule.ts`.
export const callerHeader = "X-Ducky-Caller";
export const actionHeader = "X-Ducky-Action";

export type Caller = { tool: string; id: string };
// `unclear`: an agent tool is around the command, and no ID was found.
// `terminal`: Claude Code or Codex runs in a terminal of this tool, which gives it no ID.
export type Signs = { agents: Caller[]; unclear: boolean; terminal?: string };

export const forOwner =
  "This action is for the owner, so nothing changed and nothing started.";
export const cannotTell =
  "Ducky cannot tell which agent runs this, so nothing changed and nothing started. Run it in a terminal of your own.";

const most = 8;
const part = /^([a-z]{1,20}):([\w-]{1,100})$/;
const inTerminal = /^([a-z]{1,20}):$/;
const action = /^[a-z][a-z-]{0,19}$/;

// An ID of another form is no ID of an agent tool. Ducky cannot tell with it, and not with more
// agents than it reads either, because one of those that are left out can be a bot.
export function writeCaller({ agents, terminal, unclear }: Signs) {
  const all = agents.map(({ id, tool }) => `${tool}:${id}`);
  const parts = all.filter((text) => part.test(text));
  if (parts.length && parts.length <= most) return parts.join(" ");
  if (unclear || all.length) return "unclear";
  return terminal ? terminal + ":" : "none";
}

export function readCaller(text: unknown): Signs | undefined {
  if (text === "none" || text === "unclear")
    return { agents: [], unclear: text === "unclear" };
  if (typeof text !== "string") return;
  const terminal = inTerminal.exec(text)?.[1];
  if (terminal) return { agents: [], unclear: false, terminal };
  const found = text.split(" ").map((one) => part.exec(one));
  const agents = found.flatMap((m) => (m ? [{ tool: m[1], id: m[2] }] : []));
  return agents.length === found.length && agents.length <= most
    ? { agents, unclear: false }
    : undefined;
}

export const readAction = (name: unknown) =>
  typeof name === "string" && action.test(name) ? name : "other";
