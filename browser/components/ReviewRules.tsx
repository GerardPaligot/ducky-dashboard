import { hasCode } from "../../shared/tasks.ts";
import { useQuery } from "@tanstack/react-query";
import { FileX, Pencil } from "lucide-react";
import { useId, useRef, useState } from "react";
import {
  alwaysNote,
  alwaysReviews,
  conditionOf,
  examplesOf,
  exceptDocumentation,
  ruleOf,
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
import { useAt } from "../../shared/workflows-bots.ts";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { isTeam } from "../lib/team.ts";
import { useWorkflowChange } from "../lib/workflows.ts";

// When each reviewer of a project reviews. One of them always does.
export function ReviewRules({
  project,
  reviewers,
}: {
  project: DuckyProject;
  reviewers: Bot[];
}) {
  const first = alwaysReviews(reviewers.map((b) => useAt("review", b.kind)));
  return reviewers.map((bot, i) => (
    <ReviewRule key={bot.id} {...{ project, bot }} locked={i === first} />
  ));
}

function ReviewRule({
  project,
  bot,
  locked,
}: {
  project: DuckyProject;
  bot: Bot;
  locked: boolean;
}) {
  const { data } = useDucky();
  const { sourceId } = project;
  const saved = ruleOf(data.workflows?.rules, sourceId, bot.id);
  const [drafting, setDrafting] = useState(false);
  const choice = useRef<HTMLSelectElement>(null);
  // The button that was used goes away with the form.
  const close = () => {
    setDrafting(false);
    choice.current?.focus();
  };
  const { act, busy, error } = useWorkflowChange({ done: close });
  const save = (rule?: Rule) =>
    act({ type: "rule", sourceId, botId: bot.id, rule });
  return (
    <section
      className="review-rule"
      aria-label={"When " + bot.name + " reviews"}
    >
      <h4>{bot.name}</h4>
      <label>
        When does it review?
        <select
          ref={choice}
          disabled={locked}
          value={!locked && (drafting || saved) ? "when" : "always"}
          onChange={(e) => {
            if (busy) return;
            if (e.target.value === "when") setDrafting(true);
            else if (saved) save();
            else setDrafting(false);
          }}
        >
          <option value="always">Always</option>
          <option value="when">Only when</option>
        </select>
      </label>
      {locked ? (
        <small>{alwaysNote(bot.name)}</small>
      ) : drafting ? (
        <Draft {...{ project, saved, busy, save }} cancel={close} />
      ) : (
        saved && (
          <>
            <p>It reviews only when {conditionOf(saved)}.</p>
            <button className="secondary" onClick={() => setDrafting(true)}>
              <Pencil />
              Change when it reviews
            </button>
          </>
        )
      )}
      {error && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
    </section>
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
  busy,
  save,
  cancel,
}: {
  project: DuckyProject;
  saved?: Rule;
  busy: boolean;
  save: (rule: Rule) => void;
  cancel: () => void;
}) {
  const [files, setFiles] = useState(() => saved?.files?.join("\n") ?? "");
  const [lines, setLines] = useState(() => String(saved?.lines ?? ""));
  const found = ruleIn(files, lines);
  const rule = typeof found === "object" ? found : undefined;
  const helpId = useId();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (rule && !busy) save(rule);
      }}
    >
      <label className="review-files">
        A changed file is in this list
        <textarea
          autoFocus
          aria-describedby={helpId}
          rows={5}
          placeholder={"server/\n*.sql"}
          autoCapitalize="none"
          spellCheck={false}
          value={files}
          onChange={(e) => setFiles(e.target.value)}
        />
      </label>
      <button
        type="button"
        className="secondary"
        onClick={() => setFiles(exceptDocumentation.join("\n"))}
      >
        <FileX />
        Everything except documentation
      </button>
      <small id={helpId}>
        One file or folder on each line. <code>server/</code> is everything in
        this folder. <code>*</code> is a part of a name, so <code>*.sql</code>{" "}
        is every SQL file. A <code>!</code> in front takes files away.
      </small>
      <label>
        At least this many lines changed
        <input
          type="number"
          inputMode="numeric"
          min={1}
          max={mostLines}
          value={lines}
          onChange={(e) => setLines(e.target.value)}
        />
      </label>
      <small>
        Added and removed lines count together. With a list and a number, both
        must be true.
      </small>
      {typeof found === "string" && (
        <p role="alert" className="failed">
          {found}
        </p>
      )}
      {!isTeam(project) && hasCode(project) && (
        <Tried project={project} rule={rule} />
      )}
      <div className="run-actions">
        <button className="primary" disabled={!rule || busy}>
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
