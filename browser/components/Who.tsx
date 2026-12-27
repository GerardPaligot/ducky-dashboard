import { type Bot } from "../../shared/schema/bots.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import {
  BotAlert,
  botCards,
  missingBot,
  type BotChoice,
} from "./BotChoice.tsx";
import { Cards, CreateCard, jobCards } from "./Cards.tsx";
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
  job,
  setJob,
  create,
}: {
  existing: ReturnType<typeof useExistingAgent>;
  chosen: BotChoice;
  // The bots that can do the work.
  offered: Bot[];
  // The only job that fits, if there is one.
  wanted?: ProfileId;
  onPR: boolean;
  onDesign: boolean;
  // The branch that it repairs.
  repairs?: string;
  // The job of an agent that gets no bot. Absent when it is not asked.
  job?: ProfileId;
  setJob: (job: ProfileId) => void;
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
                    : "Who takes this task?"
        }
        cards={only ? existing.cards : [...existing.cards, ...newAgents]}
        disabled={existing.checking}
      >
        {!only && !offered.length && !kept && (
          <CreateCard reason={missingBot(wanted)} create={create} />
        )}
      </Cards>
      <ExistingAgentNote existing={existing} />
      {job ? (
        <Cards legend="Which job does it get?" cards={jobCards(job, setJob)} />
      ) : (
        only &&
        (offered.length > 0 || picked) && (
          <Cards
            legend={
              wanted
                ? "Whose instructions does it get?"
                : "Which job does it get?"
            }
            cards={[
              ...bots,
              // The job is known already, so an agent can go on without a bot.
              ...(wanted || !offered.length
                ? [
                    {
                      ...{ id: "none", name: "No bot", sign: "–" },
                      details: ["Only the job"],
                      checked: !picked,
                      pick: () => pick(),
                    },
                  ]
                : []),
            ]}
          />
        )
      )}
      {!(fixing && existing.id) && (
        <BotAlert choice={chosen} offered={offered} />
      )}
    </>
  );
}
