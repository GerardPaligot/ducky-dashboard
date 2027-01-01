import { Dialog } from "@base-ui/react/dialog";
import { useState } from "react";
import { botsOf } from "../../shared/bots.ts";
import { botDifferences } from "../../shared/follow-differences.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { lessonsIn } from "../../shared/team-lessons.ts";
import { AgentFields, useAgentChoice } from "../components/AgentFields.tsx";
import { firstOrchestrator } from "../components/OrchestratorSelect.tsx";
import { Differences } from "../components/TeamEffects.tsx";
import { nameProblem } from "../lib/bots.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { setupFor } from "../lib/setup.ts";
import { useAsk } from "../lib/team.ts";
import { toolsOf } from "../../shared/state/work.ts";

type Props = {
  // The team that has the bot.
  project: DuckyProject;
  bot: Bot;
};

const isNew = "";

// Copies one bot of a team to another team. The two have nothing in common after that.
function CopyBot({ project, bot }: Props) {
  const { close, data, finish, report } = useDucky();
  const { ask, busy } = useAsk();
  const { bots = [], teams = [] } = data;
  const others = teams.filter((t) => t.id !== project.sourceId);
  const [wanted, setWanted] = useState(others.at(0)?.id);
  const team = others.find((t) => t.id === wanted) ?? others.at(0);
  // Chosen once, so that asking again makes no second bot.
  const [id] = useState(() => crypto.randomUUID());
  // Absent until the owner chooses. An empty one is a new bot.
  const [chosen, setChosen] = useState<string>();
  const [written, setWritten] = useState<string>();
  const [whole, setWhole] = useState(false);
  const tools = toolsOf(data, team?.id);
  const choice = useAgentChoice({
    ...{ tools, place: {} },
    initial: () =>
      setupFor(
        data,
        { sourceId: team?.id ?? "", kind: bot.kind },
        firstOrchestrator(tools),
      ),
  });
  if (!team) return <Dialog.Title>There is no other team</Dialog.Title>;
  const same = botsOf(bots, team.id).filter((b) => b.kind === bot.kind);
  const replaced =
    chosen === isNew
      ? undefined
      : (same.find((b) => b.id === chosen) ??
        same.find((b) => b.name === bot.name) ??
        same.at(0));
  const name = written ?? replaced?.name ?? bot.name;
  const { account } = choice.accounts;
  const settings = whole
    ? bot.settings
    : replaced
      ? replaced.settings
      : account && !choice.blocked
        ? { ...choice.value, account: account.id }
        : undefined;
  // Without what the update that gave each bot a kind still asks about the original.
  const { was: _, alike: __, ...original } = bot;
  const next: Bot | undefined = settings && {
    ...{ ...original, id: replaced?.id ?? id, sourceId: team.id },
    ...{ name: name.trim(), settings },
    // A lesson stays in its team.
    instructions: lessonsIn(bot.instructions).text,
  };
  const wrongName = nameProblem(bots, {
    ...{ id: replaced?.id ?? id, name, sourceId: team.id },
  });
  const differences = replaced && next ? botDifferences(replaced, next) : [];
  return (
    <>
      <Dialog.Title>Copy {bot.name} to another team</Dialog.Title>
      <p>
        The copy gets the picture, the instructions and the rights of {bot.name}
        , but not the conditions of when it reviews. A later change of one does
        not change the other.
      </p>
      <fieldset disabled={busy}>
        <label>
          Team
          <select
            value={team.id}
            onChange={(e) => {
              setWanted(others.find((t) => t.id === e.target.value)?.id);
              setChosen(undefined);
              setWritten(undefined);
            }}
          >
            {others.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Bot to replace
          <select
            value={replaced?.id ?? isNew}
            onChange={(e) => {
              setChosen(e.target.value);
              setWritten(undefined);
            }}
          >
            {same.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
            <option value={isNew}>A new bot</option>
          </select>
        </label>
        <label>
          Name
          <input
            value={name}
            maxLength={60}
            onChange={(e) => setWritten(e.target.value)}
          />
        </label>
        {wrongName && <small role="alert">{wrongName}</small>}
        <label className="related-option">
          <input
            type="checkbox"
            checked={whole}
            onChange={(e) => setWhole(e.target.checked)}
          />
          Also copy the tool, the account, the model and the effort
        </label>
        {!whole && !replaced && <AgentFields choice={choice} />}
        {replaced && (
          <section aria-label="What changes">
            <h3>What changes in {replaced.name}</h3>
            {differences.length ? (
              <Differences list={differences} />
            ) : (
              <small>No difference</small>
            )}
          </section>
        )}
        <div className="team-buttons">
          <button className="secondary" onClick={close}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={
              !next || !!wrongName || (!!replaced && !differences.length)
            }
            onClick={() =>
              next &&
              ask({
                title: `Copy ${bot.name} to ${team.name}?`,
                request: {
                  type: "all",
                  edit: { on: "bots", request: { type: "save", bots: [next] } },
                },
                done() {
                  finish();
                  report(`${next.name} is in ${team.name}`);
                },
              })
            }
          >
            Copy to {team.name}
          </button>
        </div>
      </fieldset>
    </>
  );
}

export const copyBot: Popup<Props> = {
  className: "project-form launch-form",
  Content: CopyBot,
};
