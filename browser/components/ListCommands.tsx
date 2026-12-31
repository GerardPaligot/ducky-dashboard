import { useMutation, useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { read, remote, send } from "../lib/connection.ts";
import { useCopy } from "../lib/copy.ts";
import { tasksIn } from "../../services/index.ts";
import {
  commands as commandsSchema,
  type Commands,
  type CommandsRequest,
  type Tried,
  type Writers,
} from "../../shared/schema/task-commands.ts";
import { type TaskSource } from "../../shared/schema/tasks.ts";
import { type Tracker } from "../../shared/tasks.ts";

// The commands of the owner that read a task list, in the form of a project.

type Fields = Required<
  Pick<CommandsRequest, "name" | "list" | "done" | "writers">
>;

// What Ducky has saved. Only a return to an older database makes it unconfirmed.
type Saved = Fields & { id: string; revision: number; isConfirmed: boolean };

const empty: Fields = { name: "", list: "", done: "", writers: "others" };

const writerNames: [Writers, string][] = [
  ["others", "Other people too"],
  ["team", "I and my team"],
  ["me", "Only I"],
];

const names = ["name", "list", "done", "writers"] as const;

const savedFrom = ({ confirmedAt, ...rest }: Commands): Saved => ({
  ...{ ...rest, done: rest.done ?? "" },
  isConfirmed: !!confirmedAt,
});

// `id` is the list that the project has already.
export function useListCommands(tracker: Tracker | "none", id?: string) {
  const words = tracker === "none" ? undefined : tasksIn({ tracker }).commands;
  const [edits, setEdits] = useState<Partial<Fields>>({});
  const [confirmed, setConfirmed] = useState(false);
  // Kept when the project is not saved after all, so a new try makes no second list.
  const [made, setMade] = useState<Saved>();
  const found = useQuery({
    queryKey: ["task-commands", id],
    enabled: !!words && !!id && !remote,
    retry: false,
    // The owner can have changed them in another window, but not under their hands.
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      read(
        "/api/task-commands?" + new URLSearchParams({ id: id! }),
        commandsSchema,
        { signal },
      ),
  });
  const trying = useMutation<Tried, Error, string>({
    mutationFn: (list) =>
      send(
        "/api/task-commands/try",
        { list, confirmed: true },
        "Ducky could not run the command.",
      ),
  });
  const saved = made ?? (found.data && savedFrom(found.data));
  const fields: Fields = { ...empty, ...saved, ...edits };
  const isEdited = names.some(
    (name) => fields[name] !== (saved ?? empty)[name],
  );
  const isKept = saved ? !isEdited && saved.isConfirmed : !!id;
  const isReady =
    !!words &&
    (isKept ||
      (!remote &&
        confirmed &&
        (!id || !!saved) &&
        !!fields.name.trim() &&
        !!fields.list.trim()));
  // The ID is there after the first save.
  const source = { tracker, id: saved?.id ?? id ?? "" } as TaskSource;
  return {
    ...{ words, fields, confirmed, found, trying, isReady },
    name: fields.name.trim(),
    isTouched: isEdited || confirmed,
    // What the owner must still do, while `source` is not there.
    step: !fields.list.trim()
      ? "Write your commands"
      : fields.name.trim()
        ? "Confirm your commands"
        : "Name your list",
    source: isReady ? source : undefined,
    confirm: setConfirmed,
    change(next: Partial<Fields>) {
      setEdits({ ...edits, ...next });
      // The owner read other commands than these.
      if ("list" in next || "done" in next) setConfirmed(false);
      if ("list" in next) trying.reset();
    },
    // Before the project itself, which names the list by its ID.
    async save(): Promise<TaskSource> {
      if (isKept) return source;
      const { done, ...rest } = fields;
      const { id, revision } = await send(
        "/api/task-commands",
        {
          ...{ name: rest.name, list: rest.list, writers: rest.writers },
          ...(saved && { id: saved.id, revision: saved.revision }),
          ...(done.trim() && { done }),
          confirmed,
        },
        "The commands were not saved.",
      );
      setMade({ ...fields, id, revision, isConfirmed: true });
      setEdits({});
      return { tracker, id } as TaskSource;
    },
  };
}

export type ListCommands = ReturnType<typeof useListCommands>;

const Result = ({ count, skipped, tasks }: Tried) => (
  <>
    <b>{count === 1 ? "1 task" : `${count} tasks`}</b>
    {tasks.length > 0 && (
      <ul>
        {tasks.map(({ id, title }) => (
          <li key={id}>
            <code>{id}</code> {title}
          </li>
        ))}
      </ul>
    )}
    {skipped.count > 0 && (
      <>
        <span className="waiting">
          {skipped.count === 1
            ? "1 line was not understood:"
            : `${skipped.count} lines were not understood:`}
        </span>
        <ul>
          {skipped.reasons.map((reason, i) => (
            <li key={i}>{reason}</li>
          ))}
        </ul>
      </>
    )}
  </>
);

export function ListCommandsForm({
  own,
  onChange,
}: {
  own: ListCommands;
  onChange: () => void;
}) {
  const id = useId();
  const copy = useCopy("Text for a bot copied");
  const { change, confirm, confirmed, fields, found, trying, words } = own;
  if (!words || remote) return null;
  if (found.isError)
    return (
      <p role="alert" className="failed">
        {found.error.message}{" "}
        <button className="inline-action" onClick={() => void found.refetch()}>
          Retry
        </button>
      </p>
    );
  if (found.isLoading) return <p role="status">Reading your commands…</p>;
  const edit = (next: Partial<Fields>) => {
    change(next);
    onChange();
  };
  const command = (field: "list" | "done", label: string, hint: string) => (
    <>
      <label htmlFor={id + field}>{label}</label>
      <textarea
        id={id + field}
        aria-describedby={`${id}${field}-hint`}
        maxLength={4000}
        rows={2}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        value={fields[field]}
        onChange={(e) => edit({ [field]: e.target.value })}
      />
      <small id={`${id}${field}-hint`}>{hint}</small>
    </>
  );
  return (
    <div className="list-commands">
      <small>{words.hint}</small>
      <label htmlFor={id + "name"}>{words.label}</label>
      <input
        id={id + "name"}
        maxLength={100}
        value={fields.name}
        onChange={(e) => edit({ name: e.target.value })}
      />
      {command(
        "list",
        "List the tasks",
        "It prints one line for each task, such as:",
      )}
      <pre>{words.line}</pre>
      {command(
        "done",
        "Mark as done (optional)",
        "“$1” is the ID of the task. Without this command, you close each task in your list.",
      )}
      <button
        type="button"
        className="secondary"
        onClick={() => copy(words.forBot)}
      >
        Copy a text for a bot that writes them
      </button>
      <small>
        If a repository has an example, read it and copy it yourself. Ducky
        never takes commands from a repository.
      </small>
      <div role="radiogroup" aria-labelledby={id + "writers"}>
        <span id={id + "writers"}>Who can write in this list</span>
        {writerNames.map(([writers, label]) => (
          <label key={writers}>
            <input
              type="radio"
              name={id + "writers"}
              checked={fields.writers === writers}
              onChange={() => edit({ writers })}
            />
            {label}
          </label>
        ))}
      </div>
      <label className="rights">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => {
            confirm(e.target.checked);
            onChange();
          }}
        />
        <span>{words.rights}</span>
      </label>
      <button
        type="button"
        className="secondary"
        disabled={!confirmed || !fields.list.trim()}
        // It keeps the focus while the command runs.
        aria-disabled={trying.isPending}
        onClick={() => trying.isPending || trying.mutate(fields.list)}
      >
        {trying.isPending ? "Trying…" : "Try it"}
      </button>
      <div role="status" className="tried">
        {trying.isError && <p className="failed">{trying.error.message}</p>}
        {trying.data && <Result {...trying.data} />}
      </div>
    </div>
  );
}
