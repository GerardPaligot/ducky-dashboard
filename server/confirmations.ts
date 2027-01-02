// The one way for a command to do what the page does. An action that matters takes two calls:
// `propose` says what will happen and gives a code, and `confirm` does exactly this, once.
//
// To add a command of the owner that changes something:
// 1. Write its action in `server/actions/`. Its `draft` makes the request that the page would
//    send, and what the owner reads before it. It changes nothing.
// 2. Write its command in `command/work.ts`, with `confirmed` of `command/confirm.ts`.
// Nothing else knows about codes. See `.agents/docs/flows/confirmations.md`.
import { randomInt, randomUUID } from "node:crypto";
import { type z } from "zod";
import { projectHash } from "../shared/page-address.ts";
import {
  type ActionAsk,
  type ConfirmAsk,
  type Outcome,
  type ShownAction,
} from "../shared/schema/confirmations.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { stable } from "../shared/team.ts";
import { type Context } from "./context.ts";
import { NotConfirmed } from "./orchestrators/guarded.ts";
import { FromOutside, Refusal } from "./refusal.ts";
import { errorIn, type Answer, type Call, type Route } from "./route.ts";
import { codeTime, type Confirmation } from "./storage/confirmations.ts";
import { type Stores } from "./storage/index.ts";
import { alone } from "./worktrees.ts";

export type Draft = {
  // The address and the body that the page would use.
  path: string;
  request: unknown;
  // What the page sends just before it, such as the text of an idea. The same one twice changes
  // nothing.
  first?: { path: string; request: unknown };
  shown: ShownAction;
  // Warnings that change alone, such as how much an account used. No code depends on them.
  passing?: string[];
  // What else has to stay the same: the digest of a text, an account or a commit.
  seen: Record<string, string>;
  // What it changes, such as "pull <url>". Two codes of one target never both count.
  target: string;
  // What Ducky says once it is done. It claims no more than the answer of the page.
  done: string;
  // For an action that needs a code only for some values: this one needs it.
  asks?: true;
};

// Only a click can do it. The link opens the page there, and the command puts the address before
// it.
export type OnPage = { page: string; says: string };

// What an action is about: one project, a project or a team, or all of Ducky.
export type Place = "project" | "team" | "ducky";

// What only one answer has, such as the key for a device. Ducky never saves it.
export type Once = { text: string; until?: string };

export type Action<Input = unknown, Project = DuckyProject | undefined> = {
  name: string;
  // Its own command, or "do".
  command: string;
  about: string;
  // The names of its values, for the help.
  values: string[];
  needsCode: boolean;
  // It needs a code only for some values, which its draft tells.
  asks?: true;
  // Without it, one project.
  place?: Place;
  // Every address that its draft can give.
  path: string | string[];
  input: z.ZodType<Input>;
  draft(
    ducky: Context,
    project: Project,
    input: Input,
    // A random ID that stays the same when the draft is made again.
    id: (name: string) => string,
  ): Promise<Draft | OnPage>;
  // Only where the decider differs from a click. Every other action uses the route.
  run?(ducky: Context, draft: Pick<Draft, "request" | "seen">): Promise<Answer>;
  // The random IDs of what the draft sends `first`. A new try uses them again, so the same text
  // is saved once.
  keeps?: string[];
  // Reads again if it happened. Without it, a lost answer stays unknown. "saved" when only what
  // the draft sends `first` did.
  happened?(
    ducky: Context,
    record: Confirmation,
  ): Promise<"done" | "nothing" | "saved" | undefined>;
  // The IDs that a script needs. Without an answer, nobody saw how it ended.
  result?(record: Confirmation, answer?: Answer): Record<string, string>;
  once?(answer: Answer): Once | undefined;
};

// Keeps the type of the input inside the definition of one action. Its draft always gets a
// project.
export const define = <Input>(
  action: Action<Input, DuckyProject> & { place?: "project" },
) => action as unknown as Action;

// The same for an action that can have no project, so its draft must check it.
export const defineShared = <Input>(
  action: Action<Input> & { place: "team" | "ducky" },
) => action as unknown as Action;

// Where a code counts.
const placeOf = ({ projectId }: Pick<ActionAsk, "projectId">) =>
  projectId ?? "ducky";

// Written out, because `Context` has one of these.
export type Confirmations = {
  // The routes exist only after the context.
  open(ducky: Context, actions: Action[], routes: Route[]): void;
  list(): Action[];
  // For the actions, which read what the page reads.
  routes(): Route[];
  propose(ask: ActionAsk): Promise<Outcome>;
  confirm(ask: ConfirmAsk, call: Call): Promise<Outcome>;
  runNow(ask: ActionAsk, call: Call): Promise<Outcome>;
};

const letters = "23456789ABCDEFGHJKMNPQRSTVWXYZ";

const newCode = () =>
  Array.from({ length: 8 }, () => letters[randomInt(letters.length)]).join("");

const nobodyKnows =
  "Nobody knows yet if it worked. Run the same command again to look.";

const nothingEnds = {
  nothing: "Nothing was done. Run the command again without the code.",
  saved:
    "Nothing started, but Ducky saved your text. Run the command again without the code, and it uses the same text.",
};

const textSaved = "Ducky saved your text, and a new try uses it again.";

const unreadNow =
  "Ducky could not read everything that this needs. Nothing was done. Try again.";

const refused = (says: string): Outcome => ({ state: "refused", says });

const joined = (...parts: (string | undefined)[]) =>
  parts.filter(Boolean).join(" ");

// Adds what nobody can read again to one answer, after the rest was saved.
function withOnce(saved: Outcome, { once }: Action, answer: Answer): Outcome {
  const one = once?.(answer);
  return one && saved.state === "done" ? { ...saved, once: one } : saved;
}

// The launch or the message in an answer, if it has one.
function launchIn({ body }: Answer) {
  type Sent = { status?: string };
  const answer = body as { assignment?: Sent; publication?: Sent } | null;
  return answer?.assignment ?? answer?.publication;
}

// How the route ended. "unsure" when it can have done something.
type End =
  | { kind: "done"; answer: Answer }
  | { kind: "refused"; says: string }
  | { kind: "page"; says: string; link: string }
  | { kind: "unsure"; says?: string };

export function endOf(answer: Answer): Exclude<End, { kind: "page" }> {
  const { status } = answer;
  const says = errorIn(answer);
  // A change of a team that the owner has to see again did nothing.
  if (status === 200 && "confirm" in Object(answer.body))
    return {
      kind: "refused",
      says: "Something changed meanwhile, so nothing was done. Run the command again without the code.",
    };
  if (status === 200) {
    const launch = launchIn(answer);
    if (!launch || launch.status === "started") return { kind: "done", answer };
    return launch.status === "failed"
      ? { kind: "refused", says: says ?? "The agent did not start. Try again." }
      : { kind: "unsure" };
  }
  return status >= 400 && status < 500
    ? { kind: "refused", says: says ?? "Ducky refused it." }
    : { kind: "unsure", says };
}

export function createConfirmations(
  store: Stores["confirmations"],
  now: () => number = Date.now,
): Confirmations {
  let known: { ducky: Context; actions: Action[]; routes: Route[] } | undefined;
  const opened = () => {
    if (!known) throw Error("The routes are not open yet");
    return known;
  };
  store.clean(now());

  // What only a click can do, from what a draft or a route threw. `FromOutside` and
  // `NotConfirmed` are refusals too, so they come first.
  function pageOf(error: unknown, projectId?: string) {
    if (error instanceof FromOutside)
      return { says: error.message, link: error.link };
    // Without a project, there is no page to open.
    if (error instanceof NotConfirmed && projectId)
      return {
        says: error.message,
        link: projectHash(projectId, { taskId: error.taskId }),
      };
  }

  function find({ action: name, input, projectId }: ActionAsk) {
    const { actions, ducky } = opened();
    const action = actions.find((a) => a.name === name);
    if (!action) return refused("Ducky has no action with this name.");
    const { place = "project" } = action;
    if (place === "ducky" && projectId !== undefined)
      return refused(
        "This action is for all of Ducky, so it takes no project.",
      );
    const project = ducky.projects.list().find((p) => p.id === projectId);
    if (!project && (place === "project" || projectId !== undefined))
      return refused("This project is not in Ducky any more.");
    const parsed = action.input.safeParse(input);
    if (!parsed.success) {
      const [{ message, path }] = parsed.error.issues;
      const field = path.join(".");
      return refused(
        `Check the values of this command${field && `: ${field}`}. ${message}`,
      );
    }
    return { action, project, input: parsed.data };
  }

  type Found = Exclude<ReturnType<typeof find>, Outcome>;

  // The draft, or why there is none. Nothing was done then.
  async function draftOf(
    { action, input, project }: Found,
    ids: Record<string, string>,
  ): Promise<{ draft: Draft } | { outcome: Outcome }> {
    try {
      const draft = await action.draft(
        opened().ducky,
        project,
        input,
        (name) => (ids[name] ??= randomUUID()),
      );
      if ("page" in draft)
        return {
          outcome: { state: "page", says: draft.says, link: draft.page },
        };
      for (const { path } of [draft, draft.first ?? draft])
        if (![action.path].flat().includes(path))
          throw Error(`${action.name} does not have ${path}`);
      if (draft.asks && !action.asks)
        throw Error(`${action.name} does not say that it can ask`);
      return { draft };
    } catch (error) {
      const page = pageOf(error, project?.id);
      if (page) return { outcome: { state: "page", ...page } };
      return {
        outcome: refused(error instanceof Refusal ? error.message : unreadNow),
      };
    }
  }

  // Calls the handler that the page uses, with the saved request.
  async function run(
    { action, project }: Pick<Found, "action" | "project">,
    {
      first,
      path,
      request,
      seen,
    }: Pick<Draft, "first" | "path" | "request" | "seen">,
    call: Call,
  ): Promise<End> {
    const { ducky, routes } = opened();
    if (first) {
      const before = await run({ action, project }, { ...first, seen }, call);
      // The action itself did not start, whatever happened to what comes before it.
      if (before.kind !== "done")
        return before.kind === "unsure"
          ? { kind: "refused", says: before.says ?? unreadNow }
          : before;
    }
    const route = routes.find((r) => r.method === "POST" && r.path === path)!;
    const asked: Call = { ...call, params: {}, value: request };
    // Before the answer, because it can remove the record that the request names.
    const touched = ducky.touchOf(route, asked);
    try {
      const ended = endOf(
        action.run
          ? await action.run(ducky, { request, seen })
          : ((await route.answer(asked)) as Answer),
      );
      return first && ended.kind === "refused"
        ? { ...ended, says: joined(ended.says, textSaved) }
        : ended;
    } catch (error) {
      const page = pageOf(error, project?.id);
      if (page) return { kind: "page", ...page };
      if (!(error instanceof Refusal)) return { kind: "unsure" };
      const says = joined(error.message, first && textSaved);
      return endOf({ status: error.status, body: { error: says } });
    } finally {
      ducky.changed(touched);
    }
  }

  // The end removes the request, so the IDs of an earlier look count.
  const idsOf = (action: Action, record: Confirmation, answer?: Answer) =>
    record.outcome && "ids" in record.outcome
      ? record.outcome.ids
      : (action.result?.(record, answer) ?? {});

  // Saves how it ended, for this confirmation and for those that ask again.
  function end(
    code: string,
    state: "done" | "refused" | "unknown",
    outcome: Outcome,
    said?: string,
  ) {
    store.end(code, { state, outcome, said }, now());
    return outcome;
  }

  // Looks if a lost action happened, and never does it again. One that still runs here has
  // the turn of its target, so it is never taken for a lost one.
  async function settle(
    record: Confirmation,
    action: Action,
    said = record.said,
  ): Promise<Outcome> {
    if (record.state !== "taken" && record.state !== "unknown")
      return record.outcome ?? refused("This code was already used.");
    const found = await action
      .happened?.(opened().ducky, record)
      .catch(() => undefined);
    const { code, done } = record;
    const ids = idsOf(action, record);
    if (found === "done")
      return end(code, "done", { state: "done", says: done, ids }, said);
    if (found)
      return end(
        code,
        "refused",
        refused(joined(said, nothingEnds[found])),
        said,
      );
    return end(
      code,
      "unknown",
      { state: "unknown", says: joined(said, nobodyKnows), ids },
      said,
    );
  }

  // `asks` is for an action that needs a code only for these values.
  async function propose(ask: ActionAsk, asks?: true): Promise<Outcome> {
    store.clean(now());
    const found = find(ask);
    if ("state" in found) return found;
    const { action } = found;
    const project = { id: placeOf(ask) };
    if (!action.needsCode && !asks)
      return refused("This action needs no code, so nothing was shown.");
    const input = ask.input;
    const last = store.recent(
      { action: action.name, projectId: project.id, input },
      now(),
    );
    const ids: Record<string, string> = {};
    for (const name of action.keeps ?? [])
      if (last && last.state !== "done" && last.ids[name])
        ids[name] = last.ids[name];
    const made = await draftOf(found, ids);
    if ("outcome" in made) return made.outcome;
    const { done, first, passing = [], path, request } = made.draft;
    const { seen, shown, target } = made.draft;
    let code = newCode();
    while (store.get(code)) code = newCode();
    const record: Confirmation = {
      ...{ code, action: action.name, projectId: project.id, target },
      ...{ state: "shown", givenAt: new Date(now()).toISOString(), input },
      ...{ ids, path, request, first, shown, seen, done },
    };
    store.add(record);
    const { task } = idsOf(action, record);
    return {
      ...{ state: "shown", code, ...(task && { task }) },
      shown: { ...shown, warnings: [...shown.warnings, ...passing] },
      until: new Date(now() + codeTime).toISOString(),
      ...(last && {
        before:
          last.outcome && "says" in last.outcome
            ? last.outcome.says
            : nobodyKnows,
      }),
    };
  }

  // The same action as it is now, in place of a code that does not count any more.
  async function again(ask: ActionAsk): Promise<Outcome> {
    const next = await propose(ask, true);
    return next.state === "shown" ? { ...next, state: "changed" } : next;
  }

  return {
    open(ducky, actions, routes) {
      known = { ducky, actions, routes };
    },
    list: () => opened().actions,
    routes: () => opened().routes,
    propose: (ask) => propose(ask),
    async confirm({ code: given, ...ask }, call) {
      const code = given.toUpperCase();
      const isSame = (record?: Confirmation) =>
        record?.action === ask.action &&
        record.projectId === placeOf(ask) &&
        stable(record.input) === stable(ask.input);
      const wrong = refused(
        "This code is not for this command. Run the command again without the code.",
      );
      const first = store.get(code);
      if (!first || !isSame(first)) return wrong;
      return alone("target " + first.target, async () => {
        const record = store.get(code);
        const action = opened().actions.find((a) => a.name === ask.action);
        if (!record || !isSame(record) || !action) return wrong;
        if (record.state !== "shown") return settle(record, action);
        if (
          now() - Date.parse(record.givenAt) >= codeTime ||
          store.takenSince(record.target, record.givenAt)
        )
          return again(ask);
        const found = find(ask);
        if ("state" in found) return found;
        const made = await draftOf(found, { ...record.ids });
        if ("outcome" in made) {
          // Nothing ran, so the code of a refusal still counts.
          if (made.outcome.state === "page")
            return end(code, "refused", made.outcome);
          return made.outcome;
        }
        const parts = (from: Draft | Confirmation) => {
          const { first, path, request, seen, shown } = from;
          // As the store keeps them, without what is undefined.
          const all = JSON.stringify({ first, path, request, seen, shown });
          return stable(JSON.parse(all));
        };
        if (parts(made.draft) !== parts(record)) return again(ask);
        // Both can have waited for the services at the same time as the clock.
        if (!store.take(code, now())) return settle(store.get(code)!, action);
        const ended = await run(found, made.draft, call);
        switch (ended.kind) {
          case "done": {
            const saved = end(code, "done", {
              ...{ state: "done", says: record.done },
              ids: idsOf(action, record, ended.answer),
            });
            return withOnce(saved, action, ended.answer);
          }
          case "refused":
            return end(code, "refused", refused(ended.says));
          case "page": {
            const { link, says } = ended;
            return end(code, "refused", { state: "page", says, link });
          }
          case "unsure":
            return settle(store.get(code)!, action, ended.says);
        }
      });
    },
    async runNow(ask, call) {
      const found = find(ask);
      if ("state" in found) return found;
      const { action } = found;
      if (action.needsCode)
        throw new Refusal(
          409,
          "This action needs a code. Run its command, which shows what it does first.",
        );
      const ids: Record<string, string> = {};
      const made = await draftOf(found, ids);
      if ("outcome" in made) return made.outcome;
      if (made.draft.asks) return propose(ask, true);
      const ended = await run(found, made.draft, call);
      switch (ended.kind) {
        case "done":
          return withOnce(
            { state: "done", says: made.draft.done, ids: {} },
            ...([action, ended.answer] as const),
          );
        case "refused":
          return refused(ended.says);
        case "page":
          return { state: "page", says: ended.says, link: ended.link };
        case "unsure":
          return {
            ...{ state: "unknown", ids: {} },
            says: joined(ended.says, "Nobody knows yet if it worked."),
          };
      }
    },
  };
}
