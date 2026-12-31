import {
  ArrowDown,
  ArrowUp,
  Check,
  Combine,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  goalLimit,
  partLimits,
  type ShownPart,
  type ShownSplit,
} from "../../shared/schema/splits.ts";
import { kept, neighbourOf } from "../../shared/splits.ts";
import { designerAt, workflowOf } from "../../shared/workflows-bots.ts";
import { useDucky } from "../lib/ducky.ts";
import { useSplitChange } from "../lib/split-clicks.ts";
import { isFree, numberIn } from "../../shared/state/splits.ts";
import { Said } from "./PlanStep.tsx";
import { ActButton, Reason } from "./ui.tsx";

type Shown = { split: ShownSplit; part: ShownPart };

const criteriaNames = (numbers: number[]) =>
  numbers.length
    ? `(${numbers.length === 1 ? "criterion" : "criteria"} ${numbers.join(", ")})`
    : "";

// Everything that the agents of a sub task read about it.
export function PartText({ part, split }: Shown) {
  const { alongside, criteria, design, goal, key, notIncluded } = part;
  const before = neighbourOf(split, key, -1);
  return (
    <>
      <Said name="Goal">{goal}</Said>
      <div className="said">
        <small>Done when</small>
        <ul>
          {criteria.map(({ covers, text }, i) => (
            <li key={i}>
              {text} <span className="muted">{criteriaNames(covers)}</span>
            </li>
          ))}
        </ul>
      </div>
      {notIncluded.length > 0 && (
        <div className="said">
          <small>Not included</small>
          <ul>
            {notIncluded.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </div>
      )}
      {alongside && before && (
        <Said name={`Runs beside sub task ${numberIn(split, before.key)}`}>
          {alongside}
        </Said>
      )}
      {design && <p>An Architect designs it before the code.</p>}
    </>
  );
}

// A sub task as the owner can change it, before the start of its agent.
export function PartEditor({ part, split }: Shown) {
  const { data } = useDucky();
  const { act, off } = useSplitChange(split);
  const [opened, setOpened] = useState<ShownSplit>();
  const buttons = useRef<HTMLDivElement>(null);
  // What gets the focus back, once the page has it again.
  const pressed = useRef<string>(undefined);
  const { id, parts, state, version } = split;
  const { key, title } = part;
  const order = parts.map((p) => p.key).join();
  // The browser takes the focus away from what changes its place, and the form takes the place
  // of its button.
  useLayoutEffect(() => {
    if (!pressed.current || opened) return;
    buttons.current
      ?.querySelector<HTMLElement>(`[data-press=${pressed.current}]`)
      ?.focus();
    pressed.current = undefined;
  }, [opened, order]);
  if (!["proposed", "running"].includes(state.kind) || !isFree(part, data))
    return null;
  const free = (by: 1 | -1) => {
    const other = neighbourOf(split, key, by);
    return other && isFree(other, data) ? other : undefined;
  };
  const [up, down] = [free(-1), free(1)];
  const all = kept(parts);
  const few =
    all.length <= partLimits.least &&
    `A split has at least ${partLimits.least} sub tasks.`;
  const at = numberIn(split, key);
  function move(to: "up" | "down") {
    pressed.current = to;
    act(
      { type: "move", id, version, key, to },
      `“${title}” is now sub task ${to === "up" ? at - 1 : at + 1} of ${all.length}`,
    );
  }
  if (opened)
    return (
      <PartForm
        {...{ part, split }}
        opened={opened}
        close={() => setOpened(undefined)}
      />
    );
  return (
    <div className="now-buttons" ref={buttons}>
      <ActButton
        className="secondary"
        data-press="up"
        off={off || (!up && "Nothing before it can change its place.")}
        aria-label={"Move up: " + title}
        onClick={() => move("up")}
      >
        <ArrowUp />
        Move up
      </ActButton>
      <ActButton
        className="secondary"
        data-press="down"
        off={off || (!down && "Nothing after it can change its place.")}
        aria-label={"Move down: " + title}
        onClick={() => move("down")}
      >
        <ArrowDown />
        Move down
      </ActButton>
      <ActButton
        className="secondary"
        off={off}
        aria-label={"Change: " + title}
        data-press="change"
        onClick={() => {
          pressed.current = "change";
          setOpened(split);
        }}
      >
        <Pencil />
        Change
      </ActButton>
      {down && (
        <ActButton
          className="secondary"
          off={off || few}
          title={few || undefined}
          aria-label={`Join “${title}” with “${down.title}”`}
          onClick={() =>
            act(
              { type: "merge", id, version, key },
              `“${title}” and “${down.title}” are one sub task now`,
            )
          }
        >
          <Combine />
          Join with the next
        </ActButton>
      )}
      {state.kind === "proposed" && (
        <ActButton
          className="secondary"
          off={off || few}
          title={few || undefined}
          aria-label={"Remove: " + title}
          onClick={() => act({ type: "remove", id, version, key })}
        >
          <Trash2 />
          Remove
        </ActButton>
      )}
    </div>
  );
}

// The fields of each criterion have their own key, so that a removal keeps what is written.
type Row = { id: number; text: string; covers: string };

const numbersIn = (text: string) =>
  [...new Set(text.match(/\d+/g)?.map(Number) ?? [])].sort((a, b) => a - b);

// `opened` is the split that the form changes, so that Ducky refuses an older one.
function PartForm({
  part,
  split,
  opened,
  close,
}: Shown & { opened: ShownSplit; close: () => void }) {
  const { data } = useDucky();
  const { act, off } = useSplitChange(split);
  const [title, setTitle] = useState(part.title);
  const [goal, setGoal] = useState(part.goal);
  const [design, setDesign] = useState(!!part.design);
  const [without, setWithout] = useState(part.notIncluded.join("\n"));
  const [rows, setRows] = useState<Row[]>(() =>
    part.criteria.map(({ covers, text }, id) => ({
      ...{ id, text, covers: covers.join(", ") },
    })),
  );
  const [sent, setSent] = useState(false);
  // Its change is in the split now. After a failure, the version is the same and the form
  // keeps its text.
  useEffect(() => {
    if (sent && split.version !== opened.version) close();
  }, [sent, split.version]);
  const project = data.projects?.find((p) => p.id === split.projectId);
  const designer =
    project &&
    designerAt(workflowOf(data.workflows?.saved, project.sourceId), data.bots);
  const known = split.criteria.map((c) => c.n);
  const notIncluded = without
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const criteria = rows
    .filter((r) => r.text.trim())
    .map((r) => ({ text: r.text.trim(), covers: numbersIn(r.covers) }));
  const strange = criteria
    .flatMap((c) => c.covers)
    .find((n) => !known.includes(n));
  const problem = !title.trim()
    ? "Write a title."
    : !goal.trim()
      ? "Write its goal."
      : !criteria.length
        ? "Write when it is done."
        : notIncluded.length > 5
          ? "Write 5 lines at most that are not included."
          : notIncluded.some((line) => line.length > 200)
            ? "A line that is not included has 200 characters at most."
            : strange !== undefined
              ? `The task has no criterion ${strange}.`
              : undefined;
  const change = (id: number, more: Partial<Row>) =>
    setRows(rows.map((r) => (r.id === id ? { ...r, ...more } : r)));
  return (
    <form
      className="part-form"
      aria-label={"Change " + part.title}
      onSubmit={(e) => {
        e.preventDefault();
        if (problem || off) return;
        const { id, version } = opened;
        const accepted = act({
          ...{ type: "edit", id, version, key: part.key, title: title.trim() },
          ...{ goal: goal.trim(), criteria, notIncluded, design },
        });
        setSent(accepted);
      }}
    >
      <label>
        Title
        <input
          autoFocus
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label>
        Goal
        <textarea
          value={goal}
          maxLength={goalLimit}
          onChange={(e) => setGoal(e.target.value)}
        />
      </label>
      <fieldset>
        <legend>Done when</legend>
        {rows.map(({ covers, id, text }, i) => (
          <div className="part-criterion" key={id}>
            <input
              aria-label={"Criterion " + (i + 1)}
              value={text}
              maxLength={300}
              onChange={(e) => change(id, { text: e.target.value })}
            />
            <input
              aria-label={`Numbers of the task for criterion ${i + 1}`}
              placeholder="Numbers"
              value={covers}
              onChange={(e) => change(id, { covers: e.target.value })}
            />
            <button
              type="button"
              className="secondary"
              aria-label={`Remove criterion ${i + 1}`}
              onClick={() => setRows(rows.filter((r) => r.id !== id))}
            >
              <Trash2 />
            </button>
          </div>
        ))}
        <small>
          The numbers say which criteria of the whole task each one is about.
        </small>
        <button
          type="button"
          className="secondary"
          disabled={rows.length >= 12}
          onClick={() =>
            setRows([
              ...rows,
              {
                id: Math.max(-1, ...rows.map((r) => r.id)) + 1,
                ...{ text: "", covers: "" },
              },
            ])
          }
        >
          <Plus />
          Add a criterion
        </button>
      </fieldset>
      <label>
        Not included, one line for each
        <textarea
          value={without}
          onChange={(e) => setWithout(e.target.value)}
        />
      </label>
      {(designer || part.design) && (
        <label className="part-design">
          <input
            type="checkbox"
            checked={design}
            onChange={(e) => setDesign(e.target.checked)}
          />
          {designer?.name ?? "The Architect"} designs it before the code
        </label>
      )}
      <div className="now-buttons">
        <ActButton className="primary" disabled={!!problem} off={off}>
          <Check />
          Save
        </ActButton>
        <button type="button" className="secondary" onClick={close}>
          Cancel
        </button>
      </div>
      <Reason>{problem ?? off}</Reason>
    </form>
  );
}

// The sub tasks that the Architect proposes, before anything starts.
export function SplitEditor({ split }: { split: ShownSplit }) {
  return (
    <ol className="split-parts">
      {split.parts.map((part, i) => (
        <li key={part.key} aria-label={`Sub task ${i + 1}`}>
          <h3>
            <span className="step-number" aria-hidden>
              {i + 1}
            </span>
            {part.title}
          </h3>
          <PartText {...{ part, split }} />
          <PartEditor {...{ part, split }} />
        </li>
      ))}
    </ol>
  );
}
