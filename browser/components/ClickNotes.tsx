import { taskName } from "../../shared/tasks.ts";
import {
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { Box, TriangleAlert } from "lucide-react";
import { type Snapshot, type Start } from "../../shared/schema/snapshot.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import {
  againLabel,
  closeLabel,
  readLabel,
  unsureLabel,
  unsureText,
  wordsFor,
} from "../lib/click-words.ts";
import {
  clicks,
  takeSentences,
  useClicks,
  useFailed,
  type Noted,
} from "../lib/clicking.ts";
import { type Click } from "../lib/clicks.ts";
import { clickOn } from "../../shared/state/clicked.ts";
import { useDucky } from "../lib/ducky.ts";
import { useForm } from "../lib/forms.ts";
import { AccountReason } from "./Accounts.tsx";
import { Status } from "./ui.tsx";

// The clicks whose failure stands beside their work, so that no notice says it again.
let noted: string[] = [];
const listeners = new Set<() => void>();
function setNoted(next: string[]) {
  noted = next;
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const headOf = (click: Click) =>
  click.phase === "unsure"
    ? unsureLabel
    : wordsFor(click.kind, click.request).failed;

const textOf = ({ phase, reason, title }: Click) =>
  phase === "unsure" ? unsureText(title, reason) : reason;

const Reason = ({ click }: { click: Click }) =>
  textOf(click) && (
    <span>
      {" "}
      <AccountReason wanted={click.account}>{textOf(click)}</AccountReason>
    </span>
  );

function Buttons({
  click,
  isHere,
  isAway,
}: {
  click: Click;
  // Its form is on screen.
  isHere?: boolean;
  // Its button is not beside the note.
  isAway?: boolean;
}) {
  const { tryAgain } = useDucky();
  const label = click.confirm ? readLabel : againLabel;
  return (
    <>
      {(click.again || click.confirm || (isAway && click.place)) && !isHere && (
        <button
          className="secondary"
          aria-label={`${label}: ${click.title}`}
          onClick={() => tryAgain(click)}
        >
          {label}
        </button>
      )}
      <button
        className="secondary"
        aria-label={`${closeLabel}: ${click.title}`}
        onClick={() => clicks.close(click.id)}
      >
        {closeLabel}
      </button>
    </>
  );
}

// For a part of the page that shows this failure itself, so that no notice does.
export function useNoted(id?: string) {
  useLayoutEffect(() => {
    if (!id) return;
    setNoted([...noted, id]);
    return () => {
      const at = noted.indexOf(id);
      setNoted(noted.filter((_, i) => i !== at));
    };
  }, [id]);
}

// Beside the real state of a work, or below a small choice: that the last action failed there,
// or that nobody confirmed it. `small` is for a row or a card of a list. `ClickSpeech` says
// it aloud.
export function ClickNote({
  small,
  isHere,
  ...place
}: Noted & { small?: boolean; isHere?: boolean }) {
  const click = useFailed(place);
  useNoted(click?.id);
  if (!click) return null;
  return (
    <div className={"click-note" + (small ? " small" : "")}>
      <p>
        <b>{headOf(click)}</b>
        <Reason click={click} />
      </p>
      <Buttons click={click} isAway={small} isHere={isHere} />
    </div>
  );
}

// The same in the form that Try again opened.
export const FormNote = () => <ClickNote form={useForm()} isHere />;

// The same over every page, for those whose work is not on screen.
export function ClickNotices() {
  const shown = useSyncExternalStore(subscribe, () => noted);
  return useClicks()
    .filter(
      (c) =>
        c.mine &&
        (c.phase === "failed" || c.phase === "unsure") &&
        !shown.includes(c.id),
    )
    .map((click) => (
      <div className="toast click-notice" key={click.id}>
        <TriangleAlert />
        <p>
          <b>
            {click.phase === "failed" && click.title + ": "}
            {headOf(click)}
          </b>
          <Reason click={click} />
        </p>
        <Buttons click={click} isAway />
      </div>
    ));
}

// The only part that speaks about clicks. An open dialog hides the page from a screen reader,
// so it stands inside of it. An `aria-live` attribute would keep the page below a second
// dialog readable.
export function ClickSpeech() {
  const list = useClicks();
  const [said, say] = useState<{ id: string; text: string }[]>([]);
  // The place must be there before its text.
  useEffect(() => {
    const next = takeSentences();
    if (next.length) say(next);
  }, [list]);
  return (
    <div className="sr-only" role="log">
      {said.map(({ id, text }) => (
        <p key={id}>{text}</p>
      ))}
    </div>
  );
}

// The words of a click in the place of the state that it changes.
export function ClickState({
  on,
  children,
}: {
  on: string[];
  children?: React.ReactNode;
}) {
  const click = clickOn(on, useDucky().shown);
  return click ? <Status tone={click.tone}>{click.label}</Status> : children;
}

export const startsIn = (
  { clicks = [] }: Pick<Snapshot, "clicks">,
  where: Pick<Start, "projectId" | "taskId"> = {},
) =>
  clicks.flatMap(({ id, label, start, tone }) =>
    start &&
    (!where.taskId || start.taskId === where.taskId) &&
    (!where.projectId || start.projectId === where.projectId)
      ? [{ id, label, start, tone }]
      : [],
  );

// The first cell of an agent in a list.
export const AgentProvider = ({
  orchestrator,
  provider,
}: Pick<Start, "orchestrator" | "provider">) => (
  <span className="provider">
    <Box
      className={provider.toLowerCase().includes("claude") ? "clay" : "blue"}
    />
    <span>
      {provider}
      <small className="block muted">{orchestratorNames[orchestrator]}</small>
    </span>
  </span>
);

// The agents that start now, in the list of agents.
export const StartingAgents = ({
  starts,
}: {
  starts: ReturnType<typeof startsIn>;
}) => {
  const { shown } = useDucky();
  return starts.map(({ id, label, start, tone }) => (
    <div className="session" key={id}>
      <div className="row agent">
        <AgentProvider {...start} />
        <b>{start.title}</b>
        <span className="agent-tasks">
          {start.taskId
            ? (shown.tasks.find((t) => t.id === start.taskId)?.title ??
              taskName(start.taskId))
            : "No linked task"}
        </span>
        <Status tone={tone}>{label}</Status>
      </div>
    </div>
  ));
};
