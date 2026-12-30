import { ClickNote } from "./ClickNotes.tsx";
import { useFailed } from "../lib/clicking.ts";
import { dropForm, FormContext, useKept } from "../lib/forms.ts";
import { hasCode } from "../../shared/tasks.ts";
import { useQuery } from "@tanstack/react-query";
import { FileX, Pencil } from "lucide-react";
import { useId, useRef, useState } from "react";
import {
  alwaysNote,
  alwaysReviews,
  examplesOf,
  exceptDocumentation,
  ruleOf,
  ruleState,
  skippedOf,
} from "../../shared/rules.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  mergedChanges,
  mostLines,
  mostPaths,
  rule as ruleSchema,
  type Rule,
} from "../../shared/schema/rules.ts";
import { onlyWithDesign, useAt } from "../../shared/workflows-bots.ts";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { isTeam } from "../lib/team.ts";
import { useWorkflowChange } from "../lib/workflows.ts";
import { Choose } from "./Choose.tsx";
import { Explain } from "./Explain.tsx";

const onlyDesigned = "Only for a task with a design.";

// When a reviewer reviews, as a state that a click changes. One of them always does.
export function ReviewRule({
  project,
  bot,
  byLead,
  reviewers,
}: {
  project: DuckyProject;
  bot: Bot;
  // Whether the Chief of Staff chooses between those that no rule skips.
  byLead: boolean;
  reviewers: Bot[];
}) {
  const { data } = useDucky();
  const { sourceId } = project;
  const uses = reviewers.map((b) => useAt("review", b.kind));
  const first = alwaysReviews(uses);
  const saved = ruleOf(data.workflows?.rules, sourceId, bot.id);
  const designed = onlyWithDesign(bot.kind, uses);
  const [open, setOpen] = useState(false);
  const [drafting, setDrafting] = useState(!!saved);
  const state = useRef<HTMLButtonElement>(null);
  // The button that was used goes away with the form.
  const close = () => {
    setOpen(false);
    state.current?.focus();
  };
  const { act } = useWorkflowChange({ done: close });
  // It keeps what the owner wrote until Ducky saved it.
  const form = `rule ${sourceId} ${bot.id}`;
  const failed = useFailed({ form });
  const save = (rule?: Rule) =>
    act({ type: "rule", sourceId, botId: bot.id, rule }, form);
  if (reviewers.indexOf(bot) === first)
    return (
      <>
        <span className="rule-state">
          {designed ? "With a design" : "Always"}
        </span>
        <small>{designed ? onlyDesigned : alwaysNote(bot.name)}</small>
      </>
    );
  return (
    <>
      <button
        ref={state}
        type="button"
        className="secondary rule-state"
        aria-expanded={open}
        aria-label={`When ${bot.name} reviews: ${ruleState(saved)}`}
        onClick={() => {
          setDrafting(!!saved || !!failed);
          setOpen(!open);
        }}
      >
        {ruleState(saved)}
        <Pencil />
      </button>
      {designed && <small>{onlyDesigned}</small>}
      {byLead && (
        <small>Only if the Chief of Staff says that it is needed.</small>
      )}
      {open && (
        <section
          className="review-rule"
          aria-label={"When " + bot.name + " reviews"}
        >
          <Choose
            name="When does it review?"
            explain={<Explain of="rules" />}
            options={[
              { value: "always", name: "Always" },
              { value: "when", name: "Only when" },
            ]}
            value={drafting ? "when" : "always"}
            choose={(value) => {
              if (value === "when") setDrafting(true);
              else if (saved) save();
              else setDrafting(false);
            }}
          />
          {drafting && (
            <FormContext value={form}>
              <Draft
                {...{ project, saved, save }}
                cancel={() => {
                  dropForm(form);
                  close();
                }}
              />
            </FormContext>
          )}
        </section>
      )}
      <ClickNote form={form} />
    </>
  );
}

// What is written until now, or why it cannot be saved.
function ruleIn(files: string, lines: string): Rule | string | undefined {
  const paths = files.split("\n").flatMap((line) => line.trim() || []);
  const list = paths.length ? [...new Set(paths)] : undefined;
  const least = lines.trim() ? Number(lines) : undefined;
  if (!list && least === undefined) return;
  if (list && list.length > mostPaths)
    return `The list takes at most ${mostPaths} lines.`;
  if (list && !ruleSchema.safeParse({ files: list }).success)
    return "Start each line at the root of the repository, without a / before it.";
  const { data } = ruleSchema.safeParse({ files: list, lines: least });
  return (
    data ??
    `Write a whole number of lines, from 1 to ${mostLines.toLocaleString("en")}.`
  );
}

// Nothing here counts before it is saved, but the example below follows it.
function Draft({
  project,
  saved,
  save,
  cancel,
}: {
  project: DuckyProject;
  saved?: Rule;
  save: (rule: Rule) => void;
  cancel: () => void;
}) {
  const [files, setFiles] = useKept(
    "files",
    () => saved?.files?.join("\n") ?? "",
  );
  const [lines, setLines] = useKept("lines", () => String(saved?.lines ?? ""));
  const found = ruleIn(files, lines);
  const rule = typeof found === "object" ? found : undefined;
  const [filesId, linesId] = [useId(), useId()];
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (rule) save(rule);
      }}
    >
      <span className="name-about">
        <label htmlFor={filesId}>A changed file is in this list</label>
        <Explain of="files" />
      </span>
      <textarea
        id={filesId}
        autoFocus
        rows={5}
        placeholder={"server/\n*.sql"}
        autoCapitalize="none"
        spellCheck={false}
        value={files}
        onChange={(e) => setFiles(e.target.value)}
      />
      <button
        type="button"
        className="secondary"
        onClick={() => setFiles(exceptDocumentation.join("\n"))}
      >
        <FileX />
        Everything except documentation
      </button>
      <div className="rule-lines">
        <span className="name-about">
          <label htmlFor={linesId}>At least this many lines changed</label>
          <Explain of="lines" />
        </span>
        <input
          id={linesId}
          type="number"
          inputMode="numeric"
          min={1}
          max={mostLines}
          value={lines}
          onChange={(e) => setLines(e.target.value)}
        />
      </div>
      {typeof found === "string" && (
        <p role="alert" className="failed">
          {found}
        </p>
      )}
      {!isTeam(project) && hasCode(project) && (
        <Tried project={project} rule={rule} />
      )}
      <div className="run-actions">
        <button className="primary" disabled={!rule}>
          Save
        </button>
        <button type="button" className="secondary" onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// What the draft would have done until now.
function Tried({ project, rule }: { project: DuckyProject; rule?: Rule }) {
  const merged = useQuery({
    queryKey: ["merged", project.id],
    staleTime: 300_000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      read(
        `/api/projects/${encodeURIComponent(project.id)}/merged`,
        mergedChanges,
        { signal, failure: "Ducky could not read the merged pull requests." },
      ),
  });
  if (merged.isFetching && !merged.data)
    return <p role="status">Reading the last merged pull requests…</p>;
  if (!merged.data)
    return (
      <p className="waiting">
        {merged.error?.message} You can still save.{" "}
        <button
          type="button"
          className="inline-action"
          onClick={() => merged.refetch()}
        >
          Retry
        </button>
      </p>
    );
  const { pulls } = merged.data;
  if (!pulls.length)
    return (
      <p>
        This project has no merged pull request yet, so there is no example.
      </p>
    );
  if (!rule) return <p>Write a list or a number to see an example.</p>;
  const { files } = rule;
  const partial = pulls.filter((p) => p.partial).length;
  const { matches, others } = examplesOf(files ?? [], merged.data);
  const isEmpty =
    !!files &&
    partial < pulls.length &&
    skippedOf({ files }, merged.data) === pulls.length - partial;
  return (
    <div className="tried">
      <p role="status">
        It would have skipped <b>{skippedOf(rule, merged.data)}</b> of the last{" "}
        {pulls.length} merged pull requests.
      </p>
      {partial > 0 && (
        <p>
          Ducky could not read every file of {partial} of them, so it counts{" "}
          {partial === 1 ? "that one" : "those"} as reviewed.
        </p>
      )}
      {isEmpty ? (
        <p className="waiting">
          No file of these pull requests is in this list. Check its lines.
        </p>
      ) : (
        files && (
          <dl>
            <Files title="In the list" paths={matches} />
            <Files title="Not in the list" paths={others} />
          </dl>
        )
      )}
    </div>
  );
}

const Files = ({ title, paths }: { title: string; paths: string[] }) =>
  paths.length > 0 && (
    <div>
      <dt>{title}</dt>
      {paths.map((path) => (
        <dd key={path}>
          <code>{path}</code>
        </dd>
      ))}
    </div>
  );
