import { Check, Tag } from "lucide-react";
import { newNames, offerPlace } from "../../shared/bot-names.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { isTeamId } from "../../shared/schema/team.ts";
import { teamNameOf } from "../../shared/team.ts";
import { useBotChange } from "../lib/bots.ts";
import { useDucky } from "../lib/ducky.ts";
import { factsOf } from "../../shared/state/follow.ts";
import { isTeam, teamProject } from "../lib/team.ts";

// Offers the new first names, as long as a bot has the earlier one of its kind and the
// owner did not refuse.
export function NewNames({ project }: { project: DuckyProject }) {
  const { data, report, show } = useDucky();
  const change = useBotChange(() => report("Your names stay"));
  const place = offerPlace(project.sourceId, data.follows);
  const count = newNames(place, data, factsOf(data).isHere).length;
  if (!count || data.keptNames?.includes(place)) return null;
  const team = isTeamId(place)
    ? teamProject({ id: place, name: teamNameOf(data, place) })
    : undefined;
  return (
    <div className="merged-bots">
      <section className="panel" aria-label="New names for your bots">
        <h3>New names for your bots</h3>
        <p>
          Ducky now has a short first name for each kind of bot. {count} of your
          bots can get theirs. Only the name changes.
          {team &&
            !isTeam(project) &&
            ` This project follows ${team.name}, so the change is made there, for all the projects that follow.`}
        </p>
        <div className="team-actions">
          <button
            className="secondary"
            disabled={change.isPending}
            onClick={() => show({ kind: "newNames", project: team ?? project })}
          >
            <Tag />
            Use the new names
          </button>
          <button
            className="secondary"
            disabled={change.isPending}
            onClick={() =>
              change.mutate({ type: "keepNames", sourceId: place })
            }
          >
            <Check />
            Keep my names
          </button>
        </div>
        {change.error && (
          <p role="alert" className="failed">
            {change.error.message}
          </p>
        )}
      </section>
    </div>
  );
}
