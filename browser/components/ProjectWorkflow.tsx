import { Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { botsOf } from "../../shared/bots.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  author,
  type TriggerId,
  type Worker,
} from "../../shared/schema/workflows.ts";
import {
  authorName,
  botAt,
  misfit,
  triggers,
  workflowOf,
} from "../../shared/workflows.ts";
import { useDucky } from "../lib/ducky.ts";
import { useWorkflowChange } from "../lib/workflows.ts";
import { MissingBot } from "./BotChoice.tsx";
import { BotTag } from "./BotTag.tsx";

// Which bot continues when another one finishes.
export function ProjectWorkflow({
  project,
  showBots,
}: {
  project: DuckyProject;
  showBots: () => void;
}) {
  const { data, show } = useDucky();
  const { sourceId } = project;
  const bots = botsOf(data.bots, sourceId);
  const { act, error, saving } = useWorkflowChange();
  const [dragged, setDragged] = useState<Bot>();
  const [over, setOver] = useState<TriggerId>();
  const [refusal, setRefusal] = useState<{ id: TriggerId; reason: string }>();
  const saved = saving ?? workflowOf(data.workflows?.saved, sourceId);
  const reviewer = botAt("review", saved, bots);
  const fixer = saved.fix === author ? author : botAt("fix", saved, bots)?.id;
  // A bot that was deleted or got another job leaves its trigger empty.
  const workflow = { ...saved, review: reviewer?.id, fix: fixer };
  const save = (next: Partial<typeof workflow>) => {
    setRefusal(undefined);
    act({ type: "save", workflow: { ...workflow, ...next } });
  };
  function drop(id: TriggerId) {
    const reason = dragged && misfit(id, dragged);
    if (reason) setRefusal({ id, reason });
    else if (dragged) save({ [id]: dragged.id });
    setDragged(undefined);
    setOver(undefined);
  }
  // Without bots, one that is on can still be turned off.
  if (!bots.length && !workflow.on)
    return (
      <section>
        <h2>Workflow</h2>
        <p>
          This project has no bots yet. A workflow needs one that writes the
          code and one that reviews it.
        </p>
        <button className="secondary" onClick={showBots}>
          <Plus />
          Create bots
        </button>
      </section>
    );
  // Why a trigger does nothing, or needs something.
  function noteOf(id: TriggerId): ReactNode {
    const { job } = triggers.find((t) => t.id === id)!;
    const lost = bots.find((b) => b.id === saved[id]);
    const reason = lost && misfit(id, lost);
    if (reason) return <p className="waiting">{reason}</p>;
    if (id === "review" && !bots.some((b) => b.job === job))
      return (
        <MissingBot
          job={job}
          create={() => show({ kind: "editBot", project, job })}
        />
      );
    if (id === "fix" && workflow.fix) {
      if (!reviewer)
        return (
          <p className="waiting">
            No bot reviews the pull request, so this trigger starts nothing.
          </p>
        );
      if (!reviewer.comments)
        return (
          <p className="waiting">
            {reviewer.name} does not post comments on GitHub, so this trigger
            cannot work with it. Change the bot, or choose another reviewer.
          </p>
        );
    }
    return null;
  }
  return (
    <section>
      <h2>
        Workflow<code>{workflow.on ? "On" : "Off"}</code>
      </h2>
      <div className="panel notification-choices">
        <label className="row select-project">
          <input
            type="checkbox"
            role="switch"
            checked={workflow.on}
            onChange={(e) => save({ on: e.target.checked })}
          />
          <span>
            <b>Use this workflow</b>
            <small>
              When this is off, no bot starts by itself after another one.
            </small>
          </span>
        </label>
      </div>
      <p className="muted mt-2">
        A change applies to the next tasks. A task that already started keeps
        its steps.
      </p>
      {error && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
      <div className="workflow">
        <ol>
          <li className="panel">
            <b>You start a bot that writes the code</b>
            <label className="workflow-option">
              <input
                type="checkbox"
                checked={workflow.openPR}
                onChange={(e) => save({ openPR: e.target.checked })}
              />
              Open the pull request without asking me
            </label>
            <small>
              {workflow.openPR
                ? "When the bot finishes without a failure, Ducky asks it to open the pull request."
                : "The workflow waits until you choose Open PR."}
            </small>
          </li>
          {triggers.map(({ id, title, job, author: byAuthor }) => {
            const chosen = workflow[id];
            const bot = bots.find((b) => b.id === chosen);
            const target = dragged && (misfit(id, dragged) ? "misfit" : "fit");
            return (
              <li
                key={id}
                className={
                  "panel trigger " +
                  (target ?? "") +
                  (over === id ? " over" : "")
                }
                aria-label={title}
                onDragOver={(e) => {
                  if (!dragged) return;
                  // Without this, the browser refuses the drop.
                  e.preventDefault();
                  setOver(id);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                    setOver(undefined);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  drop(id);
                }}
              >
                <b>{title}</b>
                <div className="slot">
                  {bot ? (
                    <BotTag bot={bot} />
                  ) : chosen === author ? (
                    authorName
                  ) : (
                    <span className="muted">Empty. It starts nothing.</span>
                  )}
                </div>
                <label>
                  Bot
                  <select
                    aria-label={"Bot for “" + title + "”"}
                    value={chosen ?? ""}
                    onChange={(e) =>
                      save({
                        [id]: (e.target.value || undefined) as
                          Worker | undefined,
                      })
                    }
                  >
                    <option value="">No bot</option>
                    {byAuthor && <option value={author}>{authorName}</option>}
                    {bots
                      .filter((b) => !misfit(id, b))
                      .map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                  </select>
                </label>
                <small>
                  It takes {byAuthor && "the bot that wrote the code, or "}a bot
                  with the job “{profileOf(job).job}”.
                </small>
                {refusal?.id === id && (
                  <p role="alert" className="failed">
                    {refusal.reason}
                  </p>
                )}
                {noteOf(id)}
              </li>
            );
          })}
          <li className="panel">
            <b>The task is ready for you</b>
            <small>Ducky never starts a second round and never merges.</small>
          </li>
        </ol>
        <div>
          <h3>Bots</h3>
          <p className="muted">
            Drag a bot to a trigger, or choose it in the menu of the trigger.
          </p>
          <ul>
            {bots.map((bot) => (
              <li
                key={bot.id}
                className="panel workflow-bot"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "copy";
                  e.dataTransfer.setData("text/plain", bot.name);
                  setRefusal(undefined);
                  setDragged(bot);
                }}
                onDragEnd={() => {
                  setDragged(undefined);
                  setOver(undefined);
                }}
              >
                <BotTag bot={bot} />
                <small>{profileOf(bot.job).job}</small>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
