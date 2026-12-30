import { type Bot } from "../../shared/schema/bots.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import {
  BotAlert,
  botCards,
  missingBot,
  type BotChoice,
} from "./BotChoice.tsx";
import { Cards, CreateCard, workCards } from "./Cards.tsx";
import { ExistingAgentNote, type useExistingAgent } from "./ExistingAgent.tsx";

// Who gets the work: a bot, which starts a new agent, or an agent that exists.
export function Who({
  existing,
  chosen,
  offered,
  wanted,
  onPR,
  onDesign,
  repairs,
  writes,
  uses,
  use,
  setUse,
  create,
}: {
  existing: ReturnType<typeof useExistingAgent>;
  chosen: BotChoice;
  // The bots that can do the work.
  offered: Bot[];
  // What the button that opened the form asks for, if it says it.
  wanted?: ProfileId;
  onPR: boolean;
  onDesign: boolean;
  // The branch that it repairs.
  repairs?: string;
  // What it writes of what the owner accepted.
  writes?: "rules" | "principles and goals" | "cleanup";
  // What it can do here. The form asks only when there are several.
  uses: readonly ProfileId[];
  use?: ProfileId;
  setUse: (use: ProfileId) => void;
  create: () => void;
}) {
  const { fixing, only } = existing;
  const { picked, kept, pick } = chosen;
  const bots = botCards(chosen, offered);
  // Fixing conflicts offers the author and the bots in one group. A bot means a new agent.
  const newAgents = bots.map((card) => ({
    ...card,
    checked: card.checked && !existing.id && !existing.undecided,
    pick() {
      existing.pick("");
      card.pick();
    },
  }));
  return (
    <>
      <Cards
        legend={
          only
            ? "Which agent continues?"
            : fixing
              ? "Who fixes the conflicts?"
              : onDesign
                ? "Who challenges the design?"
                : onPR
                  ? "Who takes this pull request?"
                  : repairs
                    ? `Who repairs ${repairs}?`
                    : writes
                      ? `Who ${writes === "cleanup" ? "does" : "writes"} the ${writes}?`
                      : "Who takes this task?"
        }
        cards={only ? existing.cards : [...existing.cards, ...newAgents]}
        disabled={existing.checking}
      >
        {!only && !offered.length && !kept && (
          <CreateCard reason={missingBot(wanted && [wanted])} create={create} />
        )}
      </Cards>
      <ExistingAgentNote existing={existing} />
      {only && (offered.length > 0 || picked) && (
        <Cards
          legend="Whose instructions does it get?"
          cards={[
            ...bots,
            // What to do is known already, so an agent can go on without a bot.
            ...(wanted || !offered.length
              ? [
                  {
                    ...{ id: "none", name: "No bot", sign: "–" },
                    details: ["Only the work"],
                    checked: !picked,
                    pick: () => pick(),
                  },
                ]
              : []),
          ]}
        />
      )}
      {uses.length > 1 && !existing.undecided && (
        <Cards
          legend={`What does ${only ? "it" : (chosen.name ?? "it")} do?`}
          cards={workCards(uses, use, setUse, !chosen.name)}
        />
      )}
      {!(fixing && existing.id) && (
        <BotAlert choice={chosen} offered={offered} />
      )}
    </>
  );
}
