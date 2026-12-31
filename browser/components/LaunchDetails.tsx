import { useKept } from "../lib/forms.ts";
import { codeName } from "../../services/index.ts";
import { useQuery } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { useState, type ReactNode } from "react";
import { type ComputerId } from "../../shared/places.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import {
  orchestratorNames,
  type OrchestratorId,
  type Provider,
} from "../../shared/schema/tools.ts";
import { toolName } from "../../shared/tool-names.ts";
import { worktreeOffer } from "../../shared/schema/worktrees.ts";
import { whereName } from "../../shared/state/computers.ts";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { AgentFields, type AgentChoice } from "./AgentFields.tsx";
import { type BotChoice } from "./BotChoice.tsx";
import { CommentsOption } from "./Commenter.tsx";
import { ExistingSetup } from "./ExistingAgent.tsx";
import { ScheduleFields, type useSchedule } from "./Plans.tsx";
import { AccountUse } from "./Quotas.tsx";
import { NotShared, worktreeName } from "./WorktreeName.tsx";

// Where an agent works on a pull request: in its worktree, or in a new one.
export function useWorktree({
  computer,
  project,
  pr,
  orchestrator,
  offered,
  ready,
  separate: opening,
}: {
  computer?: ComputerId;
  project?: DuckyProject;
  pr?: PR;
  orchestrator: OrchestratorId;
  // Off when the launch cannot share a worktree.
  offered: boolean;
  // Off while Ducky still looks for the agent that gets the work.
  ready: boolean;
  separate: boolean;
}) {
  const offer = useQuery({
    enabled: offered && ready && !!project && !!pr,
    queryKey: [
      "worktree",
      project?.id,
      pr?.number,
      pr?.headRefOid,
      orchestrator,
      computer,
    ],
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      read(
        `/api/projects/${project!.id}/worktree?` +
          new URLSearchParams({
            ...{ pr: String(pr!.number), orchestrator },
            ...(computer && { computer }),
          }),
        worktreeOffer,
        { signal },
      ),
  });
  const [separate, setSeparate] = useKept("separate", opening);
  const existing =
    !offer.isError && offer.data && "id" in offer.data
      ? offer.data.id
      : undefined;
  return {
    offered: offered && !!pr,
    checking: offer.isFetching,
    existing,
    id: separate || !offered ? undefined : existing,
    // Why the existing one is not available.
    refusal: offer.isError
      ? "Ducky could not check the worktree of this pull request."
      : offer.data && "reason" in offer.data && offer.data.reason,
    setSeparate,
  };
}

function WorktreeField({
  worktree: { checking, existing, id, refusal, setSeparate },
}: {
  worktree: ReturnType<typeof useWorktree>;
}) {
  return (
    <>
      <label>
        Worktree
        <select
          value={id ? "shared" : "new"}
          disabled={checking}
          onChange={(e) => setSeparate(e.target.value === "new")}
        >
          <option value="shared" disabled={!existing}>
            {worktreeName(true)}
          </option>
          <option value="new">{worktreeName(false)}</option>
        </select>
      </label>
      {checking ? (
        <small role="status">Checking the worktree…</small>
      ) : (
        !id && refusal && <NotShared reason={refusal} />
      )}
    </>
  );
}

type Part = { text: string; changed?: boolean };

// The bot and its name, when the form has two of them.
const named = (name: string, [first, ...rest]: Part[]) => [
  { ...first, text: `${name}: ${first.text}` },
  ...rest,
];

// The setup in a few words, and what differs from the one of the bot.
function setupParts(choice: AgentChoice, bot?: BotChoice): Part[] {
  const { orchestrator, provider, model, reasoning } = choice.value;
  const { account, picked } = choice.accounts;
  const settings = (bot?.live ?? bot?.picked)?.settings;
  return [
    {
      text: orchestratorNames[orchestrator],
      changed: settings && orchestrator !== settings.orchestrator,
    },
    {
      text: toolName({ orchestrator, provider }),
      changed: settings && provider !== settings.provider,
    },
    // On another computer, the same account can have another ID.
    ...(account &&
    settings?.account &&
    (choice.computer ? picked : account.id !== settings.account)
      ? [{ text: account.name, changed: true }]
      : []),
    {
      text: choice.current?.model ?? model ?? "Default model",
      changed: settings && model !== settings.model,
    },
    ...(settings && reasoning !== settings.reasoning
      ? [{ text: reasoning ?? "Default reasoning", changed: true }]
      : []),
  ];
}

// The account of a start, under its field.
export function ChosenAccount({
  choice: {
    accounts: { account, orchestrator, picked, provider, query },
    computer,
    value,
  },
}: {
  choice: AgentChoice;
}) {
  const { data } = useDucky();
  if (!account) return null;
  const state = picked ? undefined : query.data?.there?.state;
  return (
    <>
      {state === "allowed" && (
        <small>Allowed in place of the account of this bot.</small>
      )}
      {state === "usual" && (
        <small>The usual account of {whereName(data, computer)}.</small>
      )}
      {/* With only one, there is no field that names it. */}
      {query.data?.accounts.length === 1 && !account.unlisted && (
        <small className="wrap-anywhere">Account · {account.name}</small>
      )}
      {/* Ducky reads what the accounts used only on this Mac. */}
      {!computer && (
        <AccountUse
          account={{ orchestrator, provider, account: account.id }}
          model={value.model}
        />
      )}
    </>
  );
}

const SetupFields = ({ choice }: { choice: AgentChoice }) => (
  <AgentFields
    choice={choice}
    provider={false}
    use={<ChosenAccount choice={choice} />}
  />
);

// What is decided already and can change for this launch.
export function LaunchDetails({
  bot,
  designer,
  choice,
  agent,
  worktree,
  schedule,
  postable,
  place,
  first,
  needs,
  fields,
  children,
}: {
  // Absent for a run without a bot.
  bot?: BotChoice;
  // The bot that first writes a design. It has its own setup.
  designer?: BotChoice;
  // Absent until a bot is chosen, and for an agent that keeps its setup.
  choice?: AgentChoice;
  agent?: Agent & { provider: Provider };
  worktree: ReturnType<typeof useWorktree>;
  // Absent where nothing can start later.
  schedule?: ReturnType<typeof useSchedule>;
  // Whether the bot can post its review.
  postable: boolean;
  // Where a new worktree starts.
  place?: string;
  // The task to wait for unless the owner chooses something else.
  first?: string;
  // What waits for the owner here.
  needs?: string;
  // The fields of the setup, when they are not those of a bot.
  fields?: ReactNode;
  children?: ReactNode;
}) {
  // The same text for another bot is a new problem.
  const problem =
    needs && [bot?.picked?.id, designer?.picked?.id, needs].join(" ");
  const [opened, setOpened] = useState(!!problem);
  const [asked, setAsked] = useState(problem);
  // It opens for each new problem, and stays open once the owner solved it.
  if (problem !== asked) {
    setAsked(problem);
    if (problem) setOpened(true);
  }
  const builder = bot?.name ?? "The builder";
  const setup = choice && setupParts(choice, bot);
  const parts: Part[] = [
    ...(agent
      ? [
          { text: orchestratorNames[agent.orchestrator] },
          { text: toolName(agent) },
          { text: "Its current model" },
        ]
      : [
          ...(designer
            ? named(
                designer.name ?? "The designer",
                setupParts(designer.choice, designer),
              )
            : []),
          ...(!setup ? [] : designer ? named(builder, setup) : setup),
        ]),
    ...(postable && bot!.posting !== (bot!.live ?? bot!.picked)!.comments
      ? [
          {
            text: `${bot!.posting ? "Posts" : "Does not post"} on ${codeName()}`,
            changed: true,
          },
        ]
      : []),
    ...(worktree.offered ? [{ text: worktreeName(!!worktree.id) }] : []),
    { text: schedule?.planning ? "Starts later" : "Starts now" },
  ];
  return (
    <details
      className="launch-details"
      open={opened}
      onToggle={(e) => setOpened(e.currentTarget.open)}
    >
      <summary>
        <b>Details</b>
        <span>
          {parts.map(({ text, changed }, i) => (
            <span key={i} className={changed ? "changed" : undefined}>
              {i > 0 && " · "}
              {changed && <Pencil aria-hidden />}
              {text}
              {changed && <span className="sr-only"> (changed)</span>}
            </span>
          ))}
        </span>
      </summary>
      {agent ? (
        <ExistingSetup agent={agent} />
      ) : (
        <p>These changes are for this time only.</p>
      )}
      {schedule?.plannable && (
        <ScheduleFields schedule={schedule} first={first} />
      )}
      {worktree.offered && <WorktreeField worktree={worktree} />}
      {place && <small>{place}</small>}
      {designer && (
        <fieldset className="setup">
          <legend>{designer.name} writes the design</legend>
          <SetupFields choice={designer.choice} />
        </fieldset>
      )}
      {choice && designer ? (
        <fieldset className="setup">
          <legend>{builder} builds from it</legend>
          <SetupFields choice={choice} />
        </fieldset>
      ) : (
        choice && (fields ?? <SetupFields choice={choice} />)
      )}
      {children}
      {postable && (
        <CommentsOption checked={bot!.posting} onChange={bot!.setPosting} />
      )}
    </details>
  );
}
