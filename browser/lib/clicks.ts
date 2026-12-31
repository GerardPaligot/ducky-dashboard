// The one way to show, confirm and take back a click. The page keeps a list of them, and
// lays it over every answer of Ducky until an answer that Ducky built after the action. It
// knows no window and no React, so that a test can give it another world.
import { type AccountRef } from "../../shared/schema/quotas.ts";
import {
  type ShownClick,
  type Snapshot,
} from "../../shared/schema/snapshot.ts";
import { type ClickKind, type Kind, type Requests } from "./click-kinds.ts";
import { checkingWords, lateFirst, wordsFor } from "./click-words.ts";
import { type LineId, type Overlay } from "./navigation.ts";
import { type Entry } from "../../shared/state/work.ts";

// "checking" when only the real state can tell what happened, and "unsure" when that state
// came and does not prove it.
export type Phase = "doing" | "checking" | "done" | "failed" | "unsure";

type Changed = { run: string; at: number };

// What Try again opens.
export type Again =
  Overlay | { entry: Entry; line?: LineId } | { hash: string };

type Shared<Name extends ClickKind> = {
  kind: Name;
  request: Requests[Name];
  // The works that show it. The first one names the lock. Empty for a small choice.
  on: string[];
  // Other works whose buttons are off meanwhile.
  off: string[];
  // These go one after the other.
  scope?: string;
  // The name of the work, for a notice.
  title: string;
  start?: ShownClick["start"];
};

type Own = {
  // Only in the tab of the click. Never sent to another one.
  again?: Again;
  // Where its button is, for an action without a form.
  place?: Again;
  form?: string;
};

type State = {
  id: string;
  phase: Phase;
  changed?: Changed;
  // The count of the reads when it ended.
  endedAt?: number;
  // Of Ducky, for "failed", "checking" and "unsure".
  reason?: string;
  // The task whose text the owner has to confirm first, for "failed".
  confirm?: string;
  // The one of this Mac that is missing on another computer, for "failed" and "checking".
  account?: AccountRef;
  // This tab sent it.
  mine?: true;
  // What to say about its end.
  said?: string;
};

export type Click = {
  [Name in ClickKind]: Shared<Name> & Own & State;
}[ClickKind];

type Sent = Omit<
  Click,
  keyof Own | "mine" | "said" | "reason" | "confirm" | "account" | "endedAt"
>;

export type Message =
  | { type: "hello" }
  | { type: "click"; click: Sent }
  | { type: "end"; id: string; phase: Phase; changed?: Changed };

export type Act = {
  [Name in ClickKind]: Pick<Shared<Name>, "kind" | "request" | "title"> &
    Partial<Pick<Shared<Name>, "on" | "off" | "scope" | "start">> &
    Own & {
      // What must be there before the request. It adds what it gives back.
      first?: () => Promise<unknown>;
      // Runs once it is confirmed, and gives the text of the notice. Without the answer when
      // only a later state proved it.
      said?: (body?: unknown) => string | undefined | void;
    };
}[ClickKind];

type World = {
  kindOf: (name: ClickKind) => Kind<any> | undefined;
  send: (
    path: string,
    value: unknown,
    failure: string,
    signal: AbortSignal,
  ) => Promise<{ body: unknown; changed?: Changed }>;
  // What the error of `send` says.
  failureOf: (error: unknown) => {
    refused: boolean;
    reason?: string;
    changed?: Changed;
    confirm?: string;
    account?: AccountRef;
  };
  // Shared by the tabs of a browser. Absent when it has none.
  lock?: {
    // Says if it was free, and holds it until `run` ends.
    take: (
      name: string,
      run: (free: boolean) => Promise<void>,
    ) => Promise<void>;
    // Ends once nobody holds it.
    free: (name: string) => Promise<void>;
  };
  channel?: { post: (message: Message) => void };
  readAgain: () => unknown;
  // How long an answer can take, in milliseconds.
  limit: number;
  later: (run: () => void, ms: number) => unknown;
  cancel: (timer: unknown) => void;
};

// Until another tab whose lock is free says how its click ended.
const lastWord = 1000;

const betweenReads = 5000;

const isOpen = ({ phase }: Click) => phase === "doing" || phase === "checking";

const isNote = ({ phase }: Click) => phase === "failed" || phase === "unsure";

const keysOf = ({ off = [], on = [] }: Pick<Act, "off" | "on">) => [
  ...on,
  ...off,
];

// Whether Ducky built this answer after the end of the click.
function isAfter({ changed, endedAt }: Click, { asked, refresh }: Snapshot) {
  // It is from before the restart.
  if (refresh?.checking) return false;
  if (changed && refresh?.run)
    return (
      refresh.run !== changed.run || (refresh.startedAt ?? 0) >= changed.at
    );
  return (asked ?? 0) > (endedAt ?? Infinity);
}

const covers = (click: Click, data: Snapshot) =>
  click.phase === "done" && isAfter(click, data);

// The first click that a work shows.
export const clickOn = (keys: string[], { clicks }: Pick<Snapshot, "clicks">) =>
  clicks?.find(({ on }) => on.some((key) => keys.includes(key)));

export type Clicks = ReturnType<typeof createClicks>;

export function createClicks(world: World) {
  const { cancel, channel, failureOf, kindOf, later, limit, lock } = world;
  let list: Click[] = [];
  // How many reads the page asked for.
  let reads = 0;
  // Another one after the page went away, so that nothing from before counts.
  let visit = 0;
  let overview: Snapshot | undefined;
  const listeners = new Set<() => void>();
  // The end of the last one of each scope.
  const queues = new Map<string, Promise<unknown>>();
  const said = new Map<string, NonNullable<Act["said"]>>();
  const settled = new Map<string, unknown>();
  let laid = new WeakMap<Snapshot, Snapshot>();

  const find = (id: string) => list.find((c) => c.id === id);
  const isChoice = ({ kind, request }: Pick<Click, "kind" | "request">) =>
    !!kindOf(kind)?.isChoice?.(request);
  function set(next: Click[]) {
    list = next;
    // Another list can change what lies over the same answer.
    laid = new WeakMap();
    listeners.forEach((listener) => listener());
  }
  const update = (id: string, change: Partial<State>) =>
    set(list.map((c) => (c.id === id ? { ...c, ...change } : c)));
  function remove(...ids: string[]) {
    for (const id of ids) {
      said.delete(id);
      settled.delete(id);
    }
    if (list.some((c) => ids.includes(c.id)))
      set(list.filter((c) => !ids.includes(c.id)));
  }
  const readAgain = () =>
    void Promise.resolve(world.readAgain()).catch(() => {});
  const wait = (ms: number) =>
    new Promise<void>((resolve) => later(resolve, ms));

  // Ends with an error after the limit, also when nobody ever answers.
  function inTime<T>(run: (signal: AbortSignal) => Promise<T>) {
    const abort = new AbortController();
    let timer: unknown;
    const late = new Promise<never>((_, reject) => {
      timer = later(() => {
        reject(new Error(lateFirst));
        abort.abort();
      }, limit);
    });
    return Promise.race([run(abort.signal), late]).finally(() => cancel(timer));
  }

  // The page still has to know about every action until its overview does. An older page of
  // another project must not keep the buttons off.
  const isBusy = (click: Click) =>
    isOpen(click) ||
    (click.phase === "done" &&
      !(!kindOf(click.kind)!.own && overview && covers(click, overview)));

  const busyOn = (keys: string[]) =>
    list.find((c) => isBusy(c) && keysOf(c).some((key) => keys.includes(key)));

  function post(message: Message) {
    channel?.post(message);
  }

  function succeed(click: Click, changed?: Changed, body?: unknown) {
    const { id, kind, request } = click;
    const at = changed?.at ?? Date.now();
    settled.set(id, kindOf(kind)!.settle?.(request, at));
    return said.get(id)?.(body) ?? undefined;
  }

  // The real state proves it. Its end is said before it goes.
  function confirm(click: Click) {
    const text = succeed(click, click.changed);
    update(click.id, { phase: "done", said: text });
    remove(click.id);
  }

  // Reads the data that the snapshot does not have, until it can.
  async function readOwn(id: string, body?: unknown) {
    const click = find(id);
    if (!click) return;
    const { kind, request, scope } = click;
    let proof: void | true;
    try {
      await settled.get(id);
      proof = await kindOf(kind)!.own!(request, body);
    } catch {
      later(() => void readOwn(id), betweenReads);
      return;
    }
    const now = find(id);
    if (!now) return;
    if (now.phase === "checking" && now.mine) {
      return proof ? confirm(now) : update(id, { phase: "unsure" });
    }
    // The ones before it in the same queue ended before this read began.
    const place = list.indexOf(now);
    remove(
      ...list
        .filter(
          (c, i) =>
            i <= place &&
            (c.id === id ||
              (!!scope && c.scope === scope && c.phase === "done")),
        )
        .map((c) => c.id),
    );
  }

  function look(id: string, body?: unknown) {
    const click = find(id);
    if (click && kindOf(click.kind)!.own) void readOwn(id, body);
    else readAgain();
  }

  // Never sends it again. The real state says what happened.
  function check(
    id: string,
    why: Pick<State, "account" | "changed" | "reason"> = {},
  ) {
    const { changed } = why;
    update(id, { phase: "checking", ...why, endedAt: reads });
    post({ type: "end", id, phase: "checking", changed });
    const click = find(id);
    if (click?.mine) kindOf(click.kind)!.missed?.();
    look(id);
  }

  function fail(
    id: string,
    why: Pick<State, "account" | "confirm" | "reason">,
  ) {
    update(id, { phase: "failed", ...why });
    post({ type: "end", id, phase: "failed" });
    const { kind, request } = find(id)!;
    const { missed, own } = kindOf(kind)!;
    missed?.();
    // Another page can have changed it.
    if (own) void own(request).catch(() => {});
    else readAgain();
  }

  async function run(id: string, { first }: Act) {
    const started = visit;
    // Its page went away, or another tab has the same work.
    const isOver = () => started !== visit || !find(id);
    const click = find(id);
    if (!click || isOver()) return;
    const kind = kindOf(click.kind)!;
    let { request } = click as { request: object };
    if (first)
      try {
        const more = await inTime(first);
        request = { ...request, ...(more as object | undefined) };
      } catch (error) {
        const { reason = (error as Error).message } = failureOf(error);
        if (!isOver()) fail(id, { reason });
        return;
      }
    if (isOver()) return;
    try {
      const { body, changed } = await inTime((signal) =>
        world.send(
          kind.path,
          kind.body ? kind.body(request) : request,
          "",
          signal,
        ),
      );
      if (isOver()) return;
      const doubt = kind.doubt?.(body, request);
      if (doubt) return check(id, { reason: doubt, changed });
      const text = succeed(click, changed, body);
      update(id, { phase: "done", changed, endedAt: reads, said: text });
      post({ type: "end", id, phase: "done", changed });
      look(id, body);
    } catch (error) {
      if (isOver()) return;
      const { account, changed, confirm, reason, refused } = failureOf(error);
      if (refused) fail(id, { account, confirm, reason });
      else check(id, { account, changed, reason });
    }
  }

  // What another tab gets.
  const bare = ({ id, kind, off, on, request, scope, start, title }: Click) =>
    ({
      ...{ id, kind, off, on, request, scope, start, title },
      phase: "doing",
    }) as Sent;

  // A click of another tab, until that tab says how it ended or is gone.
  async function follow(id: string) {
    const [name] = find(id)!.on;
    if (lock && name) await lock.free("ducky." + name);
    // Nothing says when a small choice is over there.
    else await wait(limit);
    await wait(lastWord);
    if (find(id)?.phase !== "doing") return;
    update(id, { phase: "checking", endedAt: reads });
    look(id);
  }

  return {
    // The same list until something changes.
    list: () => list,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    close: (id: string) => remove(id),
    // The owner confirmed the text of this task, so the refusals that waited for it are over.
    confirmed: (taskId: string) =>
      remove(...list.filter((c) => c.confirm === taskId).map((c) => c.id)),
    isBusy,
    // The click that keeps the buttons of these works off.
    busyOn,
    // Shows the action at once, then sends it. False when the same work already has one.
    act(input: Act): boolean {
      const { said: tell, first: _, ...rest } = input;
      const { on = [], off = [], scope } = input;
      const small = isChoice(input);
      if (!small && busyOn(keysOf(input))) return false;
      const id = crypto.randomUUID();
      const click = {
        ...{
          ...rest,
          id,
          on: small ? [] : on,
          off,
          phase: "doing",
          mine: true,
        },
      } as Click;
      if (tell) said.set(id, tell);
      set([
        ...list.filter(
          (c) =>
            !(
              isNote(c) &&
              ((!!on[0] && c.on[0] === on[0]) || (!!scope && c.scope === scope))
            ),
        ),
        click,
      ]);
      const name = small ? undefined : on[0];
      const send = async () => {
        if (lock && name)
          return lock.take("ducky." + name, async (free) => {
            if (!free) return remove(id);
            post({ type: "click", click: bare(click) });
            await run(id, input);
          });
        post({ type: "click", click: bare(click) });
        await run(id, input);
      };
      const before = scope && queues.get(scope);
      const sent = before ? before.then(send) : send();
      if (scope) queues.set(scope, sent);
      return true;
    },
    // The number of a read that starts now.
    asked: () => ++reads,
    // The page shows this overview now, so it can end what was not confirmed.
    arrived(data: Snapshot) {
      overview = data;
      for (const click of list) {
        const { happened, own } = kindOf(click.kind)!;
        if (click.phase !== "checking" || own || !isAfter(click, data))
          continue;
        if (!click.mine) remove(click.id);
        else if (happened?.(data, click.request)) confirm(click);
        else update(click.id, { phase: "unsure" });
      }
    },
    // Forgets the confirmed ones that all these snapshots already have.
    cover(views: Snapshot[]) {
      if (!views.length) return;
      const old = list.filter(
        (c) => !kindOf(c.kind)!.own && views.every((data) => covers(c, data)),
      );
      if (old.length) remove(...old.map((c) => c.id));
    },
    // The snapshot with the clicks that it does not have yet.
    lay(data: Snapshot): Snapshot {
      const known = laid.get(data);
      if (known) return known;
      const shown = list.filter(
        (c) => !kindOf(c.kind)!.own && !isNote(c) && !covers(c, data),
      );
      const changed = shown
        .filter((c) => c.phase === "done" || isChoice(c))
        .reduce(
          (old, c) => kindOf(c.kind)!.apply?.(old, c.request) ?? old,
          data,
        );
      const clicks = shown.flatMap((c): ShownClick[] => {
        const { id, kind, on, phase, request, start } = c;
        const { doing = "", done = "" } = wordsFor(kind, request);
        const [label, tone] =
          phase === "done"
            ? ([done, "passed"] as const)
            : ([phase === "doing" ? doing : checkingWords, "running"] as const);
        return on.length ? [{ id, on, label, tone, start }] : [];
      });
      const next = clicks.length ? { ...changed, clicks } : changed;
      laid.set(data, next);
      return next;
    },
    // Another tab said something.
    heard(message: Message) {
      if (message.type === "hello") {
        for (const click of list) {
          if (!click.mine || !isBusy(click)) continue;
          const { changed, id, phase } = click;
          post({ type: "click", click: bare(click) });
          if (phase !== "doing") post({ type: "end", id, phase, changed });
        }
        return;
      }
      if (message.type === "click") {
        const { click } = message;
        // It can be of another version.
        if (!kindOf(click.kind) || find(click.id)) return;
        set([...list, { ...click, phase: "doing" } as Click]);
        void follow(click.id);
        return;
      }
      const { changed, id, phase } = message;
      const click = find(id);
      if (!click || click.mine) return;
      if (phase === "done") {
        succeed(click, changed);
        update(id, { phase, changed, endedAt: reads });
        look(id);
      } else if (phase === "checking") {
        // It can still happen, so this tab also waits for the real state.
        update(id, { phase, changed, endedAt: reads });
        look(id);
      } else {
        remove(id);
        readAgain();
      }
    },
    // The page goes away, and the browser ends its requests.
    leave() {
      visit++;
    },
    // It came back as it was, so nobody knows how they ended.
    back() {
      for (const { id, mine, phase } of list)
        if (mine && phase === "doing") check(id);
    },
  };
}
