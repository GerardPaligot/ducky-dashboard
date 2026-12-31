// The clicks of this page: the one store that every action uses, and the keys of each work.
import { useSyncExternalStore } from "react";
import { linksTask, repositoryOf } from "../../shared/links.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type WorktreePlace } from "../../shared/schema/worktrees.ts";
import { above } from "../../shared/stacks.ts";
import { client } from "./client.ts";
import { kinds, type ClickKind, type Requests } from "./click-kinds.ts";
import {
  checkingWords,
  offAfter,
  offReason,
  unsureText,
  wordsFor,
} from "./click-words.ts";
import { createClicks, type Act, type Click, type Message } from "./clicks.ts";
import { clickOn } from "../../shared/state/clicked.ts";
import { demoMode, failureOf, sendChange, stored } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { dropForm } from "./forms.ts";
import { worktreeHash } from "./navigation.ts";
import { key, prEntry } from "../../shared/state/work.ts";

// Only in a page: in Node, an open channel keeps a test from ending.
const channel =
  !demoMode && typeof window !== "undefined"
    ? new BroadcastChannel(stored("clicks"))
    : undefined;

const locks = demoMode ? undefined : globalThis.navigator?.locks;

// Reads what is on screen again.
const readAgain = () =>
  Promise.all(
    ["snapshot", "project"].map((name) =>
      client.refetchQueries({ queryKey: [name], type: "active" }),
    ),
  );

export const clicks = createClicks({
  // Read at each click, because these files need each other.
  kindOf: (name) => kinds[name],
  ...{ send: sendChange, failureOf, readAgain },
  lock: locks && {
    take: (name, run) =>
      locks.request(name, { ifAvailable: true }, (lock) => run(!!lock)),
    free: (name) => locks.request(name, () => {}),
  },
  channel: channel && { post: (message) => channel.postMessage(message) },
  limit: 120_000,
  // Not `AbortSignal.timeout`, which a simulated clock does not move.
  later: (run, ms) => setTimeout(run, ms),
  cancel: (timer) => clearTimeout(timer as number),
});

if (channel) {
  channel.onmessage = ({ data }: MessageEvent<Message>) => clicks.heard(data);
  channel.postMessage({ type: "hello" } satisfies Message);
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", clicks.leave);
  window.addEventListener("pageshow", ({ persisted }) => {
    if (persisted) clicks.back();
  });
}

// What a screen reader has to hear, in order. Outside of the page, because its place moves
// into an open dialog.
type Sentence = { id: string; text: string };
let sentences: Sentence[] = [];
const told = new Set<string>();
// The text of a success, for a short notice.
let notice: ((text: string) => void) | undefined;

function sentenceOf({ kind, phase, reason, request, said, title }: Click) {
  const { doing, done, failed } = wordsFor(kind, request);
  if (phase === "failed")
    return [`${title}: ${failed}.`, reason].filter(Boolean).join(" ");
  if (phase === "unsure") return unsureText(title, reason);
  // The bar of the page says the steps of a removal.
  if (kind === "removal") return;
  if (phase === "doing") return doing && `${title}: ${doing}`;
  if (phase === "done") return said ?? (done && `${title}: ${done}`);
}

clicks.subscribe(() => {
  for (const click of clicks.list()) {
    const id = click.id + click.phase;
    if (!click.mine || told.has(id)) continue;
    told.add(id);
    const text = sentenceOf(click);
    if (text) sentences = [...sentences, { id, text }];
    if (click.phase === "done" && click.said) notice?.(click.said);
  }
});

// Those that nobody heard yet.
export function takeSentences() {
  const next = sentences;
  sentences = [];
  return next;
}

export function onNotice(show: (text: string) => void) {
  notice = show;
  return () => {
    notice = undefined;
  };
}

// Shows an action at the click, then sends it. False when the same work already has one.
const act = (input: Act) =>
  clicks.act({
    ...input,
    said(body) {
      const text = input.said?.(body);
      if (input.form) dropForm(input.form);
      return text;
    },
  });

export const useClick = () => act;

export const useClicks = () =>
  useSyncExternalStore(clicks.subscribe, clicks.list);

// Why the buttons of these works are off. Undefined when they are not.
export function useOff(keys: string[]) {
  const { data, shown } = useDucky();
  const list = useClicks();
  const busy = clicks.busyOn(keys);
  if (busy && busy.phase !== "done")
    return offReason(
      busy.title,
      busy.phase === "checking"
        ? checkingWords
        : wordsFor(busy.kind, busy.request).doing,
    );
  const old = clickOn(keys, shown) ?? clickOn(keys, data);
  const over = busy ?? list.find((c) => c.id === old?.id);
  return over && offAfter(over.title);
}

// Where a note belongs: works, also for the small choices of one, the queue of a small choice, or the form that sent it.
export type Noted =
  { on: string[] } | { scope: string } | { form: string | undefined };

// The action of this tab that failed there, or that nobody confirmed.
export const useFailed = (place: Noted) =>
  useClicks().findLast(
    (c) =>
      c.mine &&
      (c.phase === "failed" || c.phase === "unsure") &&
      ("scope" in place
        ? c.scope === place.scope
        : "form" in place
          ? !!place.form && c.form === place.form
          : [...c.on, c.scope ?? ""].some((k) => place.on.includes(k))),
  );

// The small choices that the data of a control does not have yet, in the order of the clicks.
export const useChoices = <Name extends ClickKind>(name: Name) =>
  useClicks()
    .filter(
      (c) =>
        c.kind === name &&
        kinds[name].isChoice?.(c.request as Requests[Name]) &&
        ["doing", "checking", "done"].includes(c.phase),
    )
    .map((c) => c.request as Requests[Name]);

const taskKey = (id?: string) => (id ? ["Task:" + id] : []);

export function onPull(pr: PR, { tasks, workflows }: Snapshot) {
  const url = pr.url.toLowerCase();
  const ids = new Set([
    ...[pr.taskId ?? []].flat(),
    ...(pr.taskIds ?? []),
    ...tasks.filter((t) => linksTask(pr, t)).map((t) => t.id),
  ]);
  return [
    key(prEntry(pr)),
    ...[...ids].flatMap(taskKey),
    ...(workflows?.runs ?? [])
      .filter((r) => r.pull?.url.toLowerCase() === url)
      .map((r) => "Workflow:" + r.id),
  ];
}

// Those that build directly on this one.
export const overPull = (pr: PR, pulls: PR[]) =>
  above(pr, pulls).map((p) => key(prEntry(p)));

type Work = { id: string; taskId?: string };

export const onRun = ({ id, taskId }: Work) => [
  "Workflow:" + id,
  ...taskKey(taskId),
];

export const onDesign = ({ id, taskId }: Work) => [
  "Design:" + id,
  ...taskKey(taskId),
];

export const onResult = ({ id, taskId }: Work) => [
  "Result:" + id,
  ...taskKey(taskId),
];

// The other agents of its task stay usable.
export const onAgent = (id: string) => ["Agent:" + id];

export const onPlan = ({
  id,
  request,
}: {
  id: string;
  request: { taskId?: string };
}) => ["Plan:" + id, ...taskKey(request.taskId)];

type Launched = {
  taskId?: string;
  prNumber?: number;
  existingAgentId?: string;
};

// The pull request that a start is about.
export const pullOf = (
  { prNumber }: Pick<Launched, "prNumber">,
  repository: string,
  { prs }: Pick<Snapshot, "prs">,
) =>
  prs.find((p) => p.number === prNumber && repositoryOf(p.url) === repository);

// The first work that a start is about. `other` is for one without a task: the branch, the
// rules or the cleanup.
export function onLaunch(
  { existingAgentId, prNumber, taskId }: Launched,
  repository: string,
  view: Snapshot,
  other: string[] = [],
) {
  if (taskId) return taskKey(taskId);
  const pr = pullOf({ prNumber }, repository, view);
  if (pr) return [key(prEntry(pr))];
  return existingAgentId ? onAgent(existingAgentId) : other;
}

export const onRoadmap = (id: string) => ["Roadmap:" + id];

export const onSplit = ({ id, taskId }: Work) => [
  "Split:" + id,
  ...taskKey(taskId),
];

export const onProject = (sourceId: string) => ["Project:" + sourceId];

// The place of one conversation. A link adds the agent that the owner picked.
export const onChat = (projectId: string, botId = "", agentId?: string) => [
  `Chat:${projectId}:${botId}`,
  ...(agentId ? onAgent(agentId) : []),
];

// Not the task: a conversation answers nothing there.
export const onTalk = (work: string) => ["Talk:" + work];

// Ducky does one removal at a time, so the first one is the same for every place.
export const onRemoval = (place: WorktreePlace) => [
  "Worktrees",
  "Worktrees:" + worktreeHash(place),
];
