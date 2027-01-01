import { useKept } from "../lib/forms.ts";
import { botsOf } from "../../shared/bots.ts";
import { chiefOf } from "../../shared/blocked.ts";
import { designs } from "../../shared/designs.ts";
import {
  type ApprovedLaunch,
  type LaunchRequest,
} from "../../shared/schema/launch.ts";
import { hasUse } from "../../shared/schema/kinds.ts";
import { profiles } from "../../shared/schema/profiles.ts";
import { type ComputerId } from "../../shared/places.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import {
  designerAt,
  designRequest,
  twoTools,
  workflowOf,
} from "../../shared/workflows-bots.ts";
import { approverOf } from "../../shared/workflows-deciders.ts";
import { useDucky } from "../lib/ducky.ts";
import { placeOf } from "./Accounts.tsx";
import { type AgentChoice } from "./AgentFields.tsx";
import {
  BotAlert,
  botCards,
  missingBot,
  plannedBot,
  useBotChoice,
} from "./BotChoice.tsx";
import { afterHours } from "../../shared/later.ts";
import { Cards, CreateCard } from "./Cards.tsx";
import { Step, you, type Mate } from "./Team.tsx";

export const designJob = profiles.find((p) => designs(p.id))!.id;

// Whether a bot first writes a design that somebody approves, and which bot. The workflow of
// the project decides, until the owner does it for this task.
export function useDesignStep({
  computer,
  project,
  planned,
  offered,
  tools,
}: {
  computer?: ComputerId;
  project?: DuckyProject;
  // The launch of a plan that is changed.
  planned?: ApprovedLaunch;
  // Whether this launch can start with one.
  offered: boolean;
  tools: OrchestratorId[];
}) {
  const { data } = useDucky();
  const sourceId = project?.sourceId;
  const designers = botsOf(data.bots, sourceId).filter((b) =>
    hasUse(b.kind, designJob),
  );
  const workflow = workflowOf(data.workflows?.saved, sourceId ?? "");
  const usual = designerAt(workflow, data.bots);
  const [wanted, want] = useKept(
    "design",
    planned ? !!planned.designer : !!usual,
  );
  const on = offered && wanted;
  const designer = useBotChoice({
    name: "designer",
    ...{ sourceId, tools },
    place: placeOf(sourceId ?? "", computer),
    enabled: on,
    // The owner chooses between several, unless the workflow says which one.
    initial: planned?.designer
      ? plannedBot(planned.designer, data.bots)
      : (usual ?? (designers.length === 1 ? designers[0] : undefined)),
  });
  const [direction, setDirection] = useKept(
    "direction",
    planned?.designer?.instructions ?? "",
    { text: true },
  );
  // A retry in the same form must never start a second designer.
  const [requestId] = useKept("designId", () => crypto.randomUUID(), {
    text: true,
  });
  const approver = sourceId ? approverOf(sourceId, data).by : "you";
  const lead =
    sourceId && approver === "lead"
      ? chiefOf(data.bots, sourceId, workflow.final)
      : undefined;
  const { picked, choice, stale } = designer;
  const name = designer.name ?? "the designer";
  return {
    offered,
    on,
    want,
    designer,
    designers,
    name,
    // Why the task has none, when its workflow does.
    undesigned:
      offered && !wanted
        ? (planned?.undesigned ??
          (usual && "You started this task without a design."))
        : undefined,
    // Who approves it, unless the owner does.
    lead,
    // The Chief of Staff approves it when the owner did not answer.
    later: approver === "later",
    direction,
    setDirection,
    // Why the design cannot start, the first ones first.
    reasons: (on
      ? [
          [
            !picked,
            designers.length
              ? "Choose who writes the design."
              : "Create a bot for the design first.",
          ],
          [stale, `Check ${name} first.`],
          [
            picked && !hasUse(picked.kind, designJob),
            `${name} writes no design.`,
          ],
          [
            choice.blocked,
            choice.blocked &&
              // A reason can begin with the name of its orchestrator.
              `${name}: ${choice.blocked.replace(/^(It|Reading)/, (word) => word.toLowerCase())}`,
          ],
        ]
      : []) as [applies: unknown, reason?: string][],
    // The launch of the designer, for what the builder then works on.
    requestFor: (build: LaunchRequest): LaunchRequest | undefined =>
      on && picked?.id
        ? designRequest(
            build,
            { ...picked, id: picked.id, settings: choice.value },
            direction,
            requestId,
          )
        : undefined,
    // Why the builder could not work where the design is.
    conflictWith(builder: string, { value }: AgentChoice) {
      const { orchestrator } = choice.value;
      const reason =
        on &&
        picked &&
        twoTools(
          { name, orchestrator },
          { name: builder, orchestrator: value.orchestrator },
        );
      return reason ? reason + " Change one of them in Details." : undefined;
    },
  };
}

export type DesignChoice = ReturnType<typeof useDesignStep>;

// The switch, and who does what until the code starts.
export function DesignStep({
  step: { on, want, designer, designers, later, lead, name },
  builder,
  create,
}: {
  step: DesignChoice;
  builder: Mate;
  create: () => void;
}) {
  const { picked, live, stale } = designer;
  const cards = botCards(designer, designers);
  return (
    <section className="team design-step">
      <h3>
        <label>
          Start with a design
          <input
            type="checkbox"
            role="switch"
            className="switch"
            checked={on}
            onChange={(e) => want(e.target.checked)}
          />
        </label>
      </h3>
      {on && (
        <>
          {(!picked || cards.length > 1 || stale === "gone") && (
            <Cards legend="Who writes the design?" cards={cards}>
              {!designers.length && (
                <CreateCard reason={missingBot([designJob])} create={create} />
              )}
            </Cards>
          )}
          <BotAlert choice={designer} offered={designers} />
          {picked && (
            <ol aria-label="Design">
              <Step who={{ name, picture: (live ?? picked).picture }}>
                writes the design
              </Step>
              {lead ? (
                <Step who={lead}>reads and approves it</Step>
              ) : (
                <Step who={you}>edit and approve</Step>
              )}
              <Step who={builder}>builds from it</Step>
            </ol>
          )}
          {picked && later && <p>You approve first. {afterHours}</p>}
        </>
      )}
    </section>
  );
}
