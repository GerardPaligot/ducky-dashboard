import { hasCode } from "../../shared/tasks.ts";
import { codeName } from "../../services/index.ts";
import { Plus, X } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { botsOf } from "../../shared/bots.ts";
import { limitsOf } from "../../shared/limits.ts";
import { reviewPlaceOf } from "../../shared/local.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { hasUse, kindFor, kindsWith } from "../../shared/schema/kinds.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  author,
  type TriggerId,
  type Worker,
} from "../../shared/schema/workflows.ts";
import {
  apartFrom,
  botsAt,
  comparesDesign,
  healerOf,
  misfit,
  noPlace,
  titleOf,
  triggers,
  triggersFor,
  useAt,
  workersAt,
  workflowOf,
  type Trigger,
} from "../../shared/workflows-bots.ts";
import { authorName, stepNames } from "../../shared/workflows-words.ts";
import { useDucky } from "../lib/ducky.ts";
import { useLimitChange } from "../lib/limits.ts";
import { isTeam } from "../lib/team.ts";
import { useWorkflowChange } from "../lib/workflows.ts";
import { detailsOf, MissingBot } from "./BotChoice.tsx";
import { BotTag } from "./BotTag.tsx";
import { standingOf, WorkflowStanding } from "./Following.tsx";
import { ProjectLimits } from "./Limits.tsx";
import { ReviewRules } from "./ReviewRules.tsx";
import { WhereReview } from "./WhereReview.tsx";
import { WhoApproves } from "./WhoApproves.tsx";
import { WhoAnswers } from "./WhoAnswers.tsx";
import { WhoMerges } from "./WhoMerges.tsx";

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
  const inTeam = isTeam(project);
  const standing = inTeam ? undefined : standingOf(data, sourceId);
  const bots = botsOf(data.bots, sourceId);
  const { act, error, saving } = useWorkflowChange();
  const limiting = useLimitChange();
  const { reviewers: most } = limitsOf(limiting.limits, sourceId);
  const [dragged, setDragged] = useState<Bot>();
  const [over, setOver] = useState<TriggerId>();
  const adding = useRef<HTMLSelectElement>(null);
  // The bot that a trigger refused. It can fit after another change.
  const [refusal, setRefusal] = useState<{ id: TriggerId; bot: Bot }>();
  const saved = saving ?? workflowOf(data.workflows?.saved, sourceId);
  const reviewers = botsAt("review", saved, bots);
  // Without a code service, there is no pull request, and the work ends on this Mac.
  const stays = !inTeam && !hasCode(project);
  const inDucky =
    stays || reviewPlaceOf(data.workflows?.places, sourceId).in === "ducky";
  const only = (id: "fix" | "final" | "conflicts") =>
    saved[id] === author ? author : botsAt(id, saved, bots).at(0)?.id;
  const idsOf = (list: Bot[]) =>
    list.length ? list.map((b) => b.id) : undefined;
  // A bot that was deleted or got another kind leaves its trigger.
  const workflow = {
    ...saved,
    design: botsAt("design", saved, bots).at(0)?.id,
    review: idsOf(reviewers),
    fix: only("fix"),
    final: only("final"),
    ci: healerOf(saved, bots)?.id,
    conflicts: only("conflicts"),
  };
  const save = (next: Partial<typeof workflow>) => {
    setRefusal(undefined);
    act({ type: "save", workflow: { ...workflow, ...next } });
  };
  const refuses = (id: TriggerId, bot: Bot) =>
    misfit(id, bot, inDucky) ??
    (id === "review" ? noPlace(id, bot, reviewers, most, inDucky) : undefined);
  const put = (id: TriggerId, bot: Bot) =>
    save(
      id === "review"
        ? { review: idsOf([...reviewers, bot]) }
        : { [id]: bot.id },
    );
  function drop(id: TriggerId) {
    if (dragged && refuses(id, dragged)) setRefusal({ id, bot: dragged });
    else if (dragged) put(id, dragged);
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
        {standing && <WorkflowStanding {...{ sourceId, standing }} />}
        <button className="secondary" onClick={showBots}>
          <Plus />
          Create bots
        </button>
        <ProjectLimits sourceId={sourceId} change={limiting} />
      </section>
    );
  // Why a trigger does nothing, or needs something.
  function noteOf(id: TriggerId): ReactNode {
    const { uses } = triggers.find((t) => t.id === id)!;
    const lost = bots.filter((b) => workersAt(id, saved).includes(b.id));
    const reason = lost.flatMap((b) => misfit(id, b, inDucky) ?? []).join(" ");
    if (reason) return <p className="waiting">{reason}</p>;
    if (
      (id === "design" || id === "review" || id === "final") &&
      !bots.some((b) => useAt(id, b.kind))
    )
      return (
        <MissingBot
          uses={uses}
          place={inTeam ? project.name : undefined}
          create={() =>
            show({
              kind: "editBot",
              project,
              // Most projects start with a Reviewer.
              kinds: [
                ...new Set(
                  [
                    ...(id === "review" ? ["reviewer" as const] : []),
                    ...uses,
                  ].map(kindFor),
                ),
              ],
            })
          }
        />
      );
    const apart = id === "design" && apartFrom(workflow, bots);
    if (apart)
      return (
        <p className="waiting">
          {apart} Change the tool of one of them, or a task with both cannot
          start.
        </p>
      );
    const comparing = reviewers.filter((b) => comparesDesign(b.kind));
    if (id === "review" && comparing.length)
      return (
        <p>
          {new Intl.ListFormat("en").format(comparing.map((b) => b.name))}{" "}
          {comparing.length > 1 ? "start" : "starts"} only for a task with a
          design, unless you choose otherwise when you start the task.
        </p>
      );
    if (id === "fix" && workflow.fix) {
      if (!reviewers.length)
        return (
          <p className="waiting">
            {inDucky
              ? "No bot reviews the work"
              : "No bot reviews the pull request"}
            , so this trigger starts nothing.
          </p>
        );
      // Ducky gets every finding there.
      if (inDucky) return null;
      const quiet = reviewers.filter((b) => !b.comments);
      const names = new Intl.ListFormat("en").format(quiet.map((b) => b.name));
      const post = quiet.length > 1 ? "do not post" : "does not post";
      if (quiet.length === reviewers.length)
        return (
          <p className="waiting">
            {names} {post} comments on {codeName(project.repository)}, so this
            trigger cannot work. Change the bot, or choose another reviewer.
          </p>
        );
      if (quiet.length)
        return (
          <p className="waiting">
            {names} {post} comments on {codeName(project.repository)}, so this
            trigger does not send those findings. They stay in the answer of the
            agent.
          </p>
        );
    }
    return null;
  }
  function slotOf(trigger: Trigger) {
    const { id, uses, author: byAuthor, several } = trigger;
    const title = titleOf(trigger, inDucky);
    const chosen = id === "review" ? undefined : workflow[id];
    const here = botsAt(id, workflow, bots);
    const full = several && here.length >= most;
    const refused = refusal?.id === id && refuses(id, refusal.bot);
    const target = dragged && (refuses(id, dragged) ? "misfit" : "fit");
    // The bots that the menu offers.
    const offered = bots.filter((b) =>
      several ? !refuses(id, b) : !misfit(id, b),
    );
    return (
      <li
        key={id}
        className={
          "panel trigger " + (target ?? "") + (over === id ? " over" : "")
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
        {id === "final" && <p>{stepNames.final}</p>}
        <div className="slot">
          {here.map((bot) =>
            several ? (
              <span key={bot.id} className="chosen-bot">
                <BotTag bot={bot} use={useAt(id, bot.kind)} />
                <button
                  className="secondary"
                  aria-label={"Remove " + bot.name}
                  onClick={() => {
                    save({
                      review: idsOf(reviewers.filter((b) => b.id !== bot.id)),
                    });
                    // This button goes away with its bot.
                    adding.current?.focus();
                  }}
                >
                  <X />
                </button>
              </span>
            ) : (
              <BotTag key={bot.id} bot={bot} use={useAt(id, bot.kind)} />
            ),
          )}
          {!here.length &&
            (chosen === author ? (
              authorName
            ) : (
              <span className="muted">
                {id === "design"
                  ? "Empty. Each task starts with the code."
                  : "Empty. It starts nothing."}
              </span>
            ))}
        </div>
        {several ? (
          <label>
            Add
            <select
              ref={adding}
              aria-label={"Add a bot to “" + title + "”"}
              value=""
              onChange={(e) => {
                const bot = offered.find((b) => b.id === e.target.value);
                if (bot) put(id, bot);
              }}
            >
              {/* It stays without a choice too, so that the keyboard keeps its place. */}
              <option value="">
                {full
                  ? "Full"
                  : offered.length
                    ? "Choose a bot"
                    : "No other bot fits"}
              </option>
              {offered.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label>
            Bot
            <select
              aria-label={"Bot for “" + title + "”"}
              value={chosen ?? ""}
              onChange={(e) =>
                save({
                  [id]: (e.target.value || undefined) as Worker | undefined,
                })
              }
            >
              <option value="">No bot</option>
              {byAuthor && <option value={author}>{authorName}</option>}
              {offered.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <small>
          It takes {byAuthor && "the bot that wrote the code, or "}
          {several && most > 1 && `up to ${most} bots, each `}
          {kindsWith(uses)}.
          {several &&
            " They start together, or in groups when there is not enough room, and Ducky waits for all of them."}
          {id === "design" &&
            " It writes a design first, and the bot that writes the code follows it."}
          {id === "final" &&
            (stays
              ? " It reads the task, the changes and every finding, and changes nothing. Then the work is finished, goes back to a bot, or waits for your answer."
              : " It reads the task, the changes, CI and every comment, and changes nothing. Then it answers Merge, Send back or Ask you.")}
        </small>
        {id === "final" && chosen && !stays && (
          <>
            <label>
              If CI failed
              <select
                aria-label="Who fixes a failed CI"
                value={workflow.ci ?? ""}
                onChange={(e) => save({ ci: e.target.value || undefined })}
              >
                <option value="">{authorName}</option>
                {bots
                  .filter((b) => hasUse(b.kind, "ci-fixer"))
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
              </select>
            </label>
            <small>
              When this check sends the work back because CI failed, this bot
              gets it.
            </small>
          </>
        )}
        {id === "design" &&
          chosen &&
          (inTeam ? (
            <p>
              You choose who approves it in each project. Until then, it is the
              Chief of Staff if the project has one.
            </p>
          ) : (
            <WhoApproves project={project} final={workflow.final} />
          ))}
        {/* Any other bot gets this answer. */}
        {full && !refused && (
          <p>{noPlace(id, { ...here[0], id: "" }, here, most, inDucky)}</p>
        )}
        {refused && (
          <p role="alert" className="failed">
            {refused}
          </p>
        )}
        {noteOf(id)}
        {several && <WhereReview project={project} />}
        {several && <ReviewRules project={project} reviewers={reviewers} />}
      </li>
    );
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
              {inTeam
                ? "When this is off, it is also off in the projects that follow."
                : stays
                  ? "When this is off, no bot starts by itself after another one, also for a task that already started. The work still ends on this Mac."
                  : "When this is off, no bot starts by itself after another one, none fixes conflicts, and Ducky merges nothing, also for a task that already started."}
            </small>
          </span>
        </label>
      </div>
      <p className="muted mt-2">
        {inTeam
          ? "A change applies to the next tasks of the projects that follow. A task that already started keeps its steps."
          : "A change applies to the next tasks. A task that already started keeps its steps."}
      </p>
      {standing && <WorkflowStanding {...{ sourceId, standing }} />}
      {error && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
      <ProjectLimits
        sourceId={sourceId}
        reviewing={reviewers.length}
        inDucky={inDucky}
        change={limiting}
      />
      <div className="workflow">
        <div>
          <ol>
            {triggers.filter((t) => t.id === "design").map(slotOf)}
            <li className="panel">
              <b>
                {workflow.design
                  ? "The design is approved, and a bot writes the code"
                  : "You start a bot that writes the code"}
              </b>
              {!stays && (
                <label className="workflow-option">
                  <input
                    type="checkbox"
                    checked={workflow.openPR}
                    onChange={(e) => save({ openPR: e.target.checked })}
                  />
                  Open the pull request without asking me
                </label>
              )}
              <small>
                {stays
                  ? "When the bot finishes without a failure, Ducky asks it to run the checks of the project and to commit the work on its own branch. Nobody pushes it."
                  : !workflow.openPR
                    ? "The workflow waits until you choose Open PR."
                    : inDucky && reviewers.length > 0
                      ? "When every finding has an answer, Ducky asks the bot to open the pull request."
                      : "When the bot finishes without a failure, Ducky asks it to open the pull request."}
              </small>
            </li>
            {triggers
              .filter((t) => t.id !== "design" && t.id !== "conflicts")
              .map(slotOf)}
            <li className="panel trigger">
              <b>The work is finished</b>
              {inTeam ? (
                <p>You choose who merges in each project.</p>
              ) : stays ? (
                <p>
                  It stays on this Mac, and you merge it yourself. Ducky sees by
                  itself when the default branch has it. After a squash, choose
                  Done.
                </p>
              ) : (
                <WhoMerges project={project} checked={!!workflow.final} />
              )}
            </li>
          </ol>
          <div className="any-time">
            <h3>
              {stays
                ? "At any time until it is finished"
                : "At any time until it is merged"}
            </h3>
            <ul>
              {triggersFor(stays)
                .filter((t) => t.id === "conflicts")
                .map(slotOf)}
              <li className="panel trigger">
                <b>An agent stops before its step is done</b>
                <WhoAnswers project={project} />
              </li>
            </ul>
          </div>
        </div>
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
                {detailsOf(bot).map((kind) => (
                  <small key={kind}>{kind}</small>
                ))}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
