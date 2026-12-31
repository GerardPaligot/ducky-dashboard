import { botsOf } from "../../shared/bots.ts";
import { followersOf } from "../../shared/follow-sync.ts";
import { type NamedTeam } from "../../shared/schema/team.ts";
import { useDucky } from "../lib/ducky.ts";
import { factsOf } from "../../shared/state/follow.ts";
import { teamHash } from "../lib/navigation.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { BotPicture } from "./BotTag.tsx";
import { TeamAccounts } from "./TeamAccounts.tsx";

// One team in the list, with what tells it from the others.
export function TeamCard({ team: { id, name } }: { team: NamedTeam }) {
  const { data } = useDucky();
  const bots = botsOf(data.bots, id);
  const { length } = followersOf(data, id, factsOf(data));
  return (
    <li>
      <a className="panel team-card" href={teamHash(id)}>
        <b>{name}</b>
        {bots.length > 0 && (
          <span className="team-pictures">
            {bots.map((bot) => (
              <span key={bot.id} title={bot.name}>
                <BotPicture picture={bot.picture} />
              </span>
            ))}
          </span>
        )}
        <small>
          {bots.length ? counted(bots.length, "bot") : "No bots yet"} ·{" "}
          {length ? counted(length, "project") : "No project"}
        </small>
        <TeamAccounts bots={bots} />
      </a>
    </li>
  );
}
