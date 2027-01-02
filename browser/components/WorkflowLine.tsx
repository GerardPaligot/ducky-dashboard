import { openPullNames, settingNames } from "../../shared/setting-names.ts";
import { type ReactNode } from "react";
import { type Bot } from "../../shared/schema/bots.ts";
import { hasUse, kindFor } from "../../shared/schema/kinds.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  author,
  type TriggerId,
  type Worker,
  type Workflow,
} from "../../shared/schema/workflows.ts";
import { hasCode } from "../../shared/tasks.ts";
import {
  noPlace,
  reviewsOf,
  reviewUse,
  triggers,
  useAt,
  usesIn,
} from "../../shared/workflows-bots.ts";
import { useDucky } from "../lib/ducky.ts";
import { type WorkflowSetup } from "../lib/workflowLines.ts";
import { type WorkflowLine as LineState } from "../../shared/state/setup-line.ts";
import { MissingBot } from "./BotChoice.tsx";
import { BotList } from "./BotList.tsx";
import { Choose, InEach } from "./Choose.tsx";
import { EarlyPull } from "./EarlyPull.tsx";
import { Explain } from "./Explain.tsx";
import { CompassEntry } from "./Compass.tsx";
import { Garden } from "./Garden.tsx";
import { Learning } from "./Learning.tsx";
import { RefineBig } from "./RefineFirst.tsx";
import { ReviewerLimit } from "./Limits.tsx";
import { ReviewRule } from "./ReviewRules.tsx";
import { SameModel } from "./SameModel.tsx";
import { WhatCorrected } from "./WhatCorrected.tsx";
import { Summary, WhereReview } from "./WhereReview.tsx";
import { WhoAnswers } from "./WhoAnswers.tsx";
import { WhoApproves } from "./WhoApproves.tsx";
import { WhoChooses } from "./WhoChooses.tsx";
import { WhoMerges } from "./WhoMerges.tsx";

export type WorkflowLineProps = {
  project: DuckyProject;
  setup: WorkflowSetup;
  save: (next: Partial<Workflow>) => void;
  // They are in the tab Results.
  seeAnswers?: () => void;
};

// What the owner can change in an open line of the workflow.
export function WorkflowLine({
  line: { id, missing },
  seeAnswers,
  ...props
}: WorkflowLineProps & { line: LineState }) {
  const { project, save, setup } = props;
  const { inDucky, inTeam, stays, workflow } = setup;
  if (missing && id !== "review")
    return <Missing {...{ id, missing, project, setup }} />;
  switch (id) {
    case "design":
      return (
        <>
          <OneBot id={id} {...props} />
          {workflow.design &&
            (inTeam ? (
              <InEach name={settingNames.design} />
            ) : (
              <WhoApproves project={project} final={workflow.final} />
            ))}
        </>
      );
    case "code":
      return (
        <>
          <p>You choose this bot when you start a task.</p>
          <RefineBig project={project} inTeam={inTeam} />
        </>
      );
    case "pull":
      return (
        <>
          <Choose
            name={settingNames.openPull}
            options={[
              { value: "auto", name: openPullNames.on },
              { value: "you", name: openPullNames.off },
            ]}
            value={workflow.openPR ? "auto" : "you"}
            choose={(value) => save({ openPR: value === "auto" })}
          />
          <EarlyPull project={project} inTeam={inTeam} />
          {inDucky && <Summary project={project} />}
        </>
      );
    case "review":
      return <Reviewers missing={missing} {...props} />;
    case "fix":
      return (
        <>
          <OneBot id={id} {...props} />
          <WhatCorrected project={project} />
        </>
      );
    case "conflicts":
      return <OneBot id={id} {...props} />;
    case "final":
      return (
        <>
          <OneBot id={id} {...props} />
          {workflow.final && !stays && <FailedCI {...props} />}
        </>
      );
    case "merge":
      return inTeam ? (
        <InEach name={settingNames.merge} />
      ) : hasCode(project) ? (
        <WhoMerges
          project={project}
          checked={!!workflow.final}
          seeAnswers={seeAnswers}
        />
      ) : (
        <p>You merge it yourself, because this project has no pull requests.</p>
      );
    case "blocked":
      return <WhoAnswers project={project} />;
    case "lessons":
      return inTeam ? (
        <InEach name="When does it learn?" />
      ) : (
        <Learning project={project} />
      );
    case "garden":
      return inTeam ? (
        <InEach name="When does it look?" />
      ) : (
        <Garden project={project} />
      );
    case "compass":
      return inTeam ? (
        <InEach name="Principles and goals" />
      ) : (
        <CompassEntry project={project} />
      );
  }
}

// No bot of the project can do this step.
function Missing({
  id,
  missing,
  project,
  setup: { inTeam },
}: Pick<WorkflowLineProps, "project" | "setup"> &
  Required<Pick<LineState, "id" | "missing">>) {
  const { show } = useDucky();
  return (
    <MissingBot
      uses={missing}
      place={inTeam ? project.name : undefined}
      create={() =>
        show({
          kind: "editBot",
          project,
          kinds: [
            ...new Set([
              // Most projects start with a Reviewer.
              ...(id === "review" ? [kindFor("reviewer")] : []),
              ...missing.map(kindFor),
            ]),
          ],
        })
      }
    />
  );
}

// One bot does this step, or nobody.
function OneBot({
  id,
  project,
  save,
  setup: { bots, saved, workflow },
}: WorkflowLineProps & { id: Exclude<TriggerId, "review"> }) {
  const chosen = workflow[id];
  return (
    <BotList
      name="Who does it?"
      bots={bots.filter((b) => useAt(id, b.kind))}
      chosen={chosen ? [chosen] : []}
      choose={(worker?: Worker) => {
        // One that does not fit any more goes away with the choice of nobody.
        if (worker !== saved[id]) save({ [id]: worker });
      }}
      byAuthor={triggers.find((t) => t.id === id)!.author}
      none
      more={(bot) =>
        id === "final" && <SameModel project={project} bot={bot} />
      }
    />
  );
}

function FailedCI({ save, setup: { bots, workflow } }: WorkflowLineProps) {
  const name = settingNames.ci;
  return (
    <section className="line-part">
      <span className="name-about">
        <h4>{name}</h4>
        <Explain of="ci" />
      </span>
      <BotList
        name={name}
        bots={bots.filter((b) => hasUse(b.kind, "ci-fixer"))}
        chosen={[workflow.ci ?? author]}
        choose={(worker) => {
          const ci = worker === author ? undefined : worker;
          if (ci !== workflow.ci) save({ ci });
        }}
        byAuthor
      />
    </section>
  );
}

// What a reviewer does, for a kind that has several reviews.
function ReviewChoice({
  bot,
  save,
  setup: { reviewers, workflow },
}: Pick<WorkflowLineProps, "save" | "setup"> & { bot: Bot }) {
  const uses = reviewsOf(bot.kind);
  if (uses.length < 2) return null;
  const use = reviewUse(workflow, bot);
  return (
    <section className="review-use" aria-label={"What " + bot.name + " does"}>
      <Choose
        name="What does it do?"
        explain={<Explain of="reviewUse" />}
        options={uses.map((value) => ({ value, name: profileOf(value).use }))}
        value={use}
        choose={(value) =>
          save({
            uses: usesIn(
              { uses: { ...workflow.uses, [bot.id]: value } },
              reviewers,
            ),
          })
        }
      />
      <small>{profileOf(use).description}</small>
    </section>
  );
}

function Reviewers({
  missing,
  project,
  save,
  setup,
}: WorkflowLineProps & Pick<LineState, "missing">) {
  const { bots, inTeam, most, reviewers, workflow } = setup;
  const full = reviewers.length >= most;
  const others = (bot: Bot) => reviewers.filter((b) => b.id !== bot.id);
  const fitting = bots.filter((b) => useAt("review", b.kind));
  // Any other bot gets this answer.
  const reason: ReactNode =
    full &&
    fitting.length > reviewers.length &&
    noPlace("review", { ...fitting[0]!, id: "" }, reviewers, most);
  return (
    <>
      <WhereReview project={project} />
      {missing ? (
        <Missing id="review" {...{ missing, project, setup }} />
      ) : (
        <section className="line-part">
          <span className="name-about">
            <h4>Who reviews?</h4>
            <Explain of="rules" />
          </span>
          <BotList
            name="Who reviews?"
            bots={fitting}
            chosen={reviewers.map((b) => b.id)}
            full={full}
            choose={(id) => {
              const bot = fitting.find((b) => b.id === id)!;
              const left = others(bot);
              const next =
                left.length < reviewers.length ? left : [...reviewers, bot];
              save({
                review: next.length ? next.map((b) => b.id) : undefined,
                uses: usesIn(workflow, next),
              });
            }}
            more={(bot) => (
              <>
                <SameModel project={project} bot={bot} />
                <ReviewRule
                  {...{ project, bot, reviewers }}
                  byLead={setup.chooses === "lead"}
                />
                <ReviewChoice {...{ bot, save, setup }} />
              </>
            )}
          />
          {reason && <small>{reason}</small>}
        </section>
      )}
      <WhoChooses project={project} final={workflow.final} inTeam={inTeam} />
      {bots.length > 0 && (
        <ReviewerLimit
          sourceId={project.sourceId}
          reviewing={reviewers.length}
        />
      )}
    </>
  );
}
