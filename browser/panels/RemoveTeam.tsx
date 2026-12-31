import { Dialog } from "@base-ui/react/dialog";
import { useMutation } from "@tanstack/react-query";
import { choiceOf, letsChief } from "../../shared/blocked.ts";
import { botsOf } from "../../shared/bots.ts";
import { followersOf } from "../../shared/follow-sync.ts";
import { type NamedTeam } from "../../shared/schema/team.ts";
import { teamsWithBots } from "../../shared/team.ts";
import { holding } from "../lib/client.ts";
import { useDucky } from "../lib/ducky.ts";
import { answererNames } from "../../shared/state/blocked.ts";
import { factsOf, folderName } from "../../shared/state/follow.ts";
import { useGone } from "../lib/gone.ts";
import { type Popup } from "../lib/popup.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { sendTeam, useAsk } from "../lib/team.ts";

type Props = { team: NamedTeam };

// A team goes away only when no project follows it, so those come first.
function RemoveTeam({ team: { id, name } }: Props) {
  const { close, data, finish, go, notify, refresh, report, show } = useDucky();
  const gone = useGone();
  const { ask, busy } = useAsk();
  const { length } = botsOf(data.bots, id);
  const followers = followersOf(data, id, factsOf(data)).map((f) => f.sourceId);
  const others = teamsWithBots(data).filter((t) => t.id !== id);
  const { answering } = data.workflows ?? {};
  const by = choiceOf(answering, id);
  const answers =
    letsChief(by) && followers.some((one) => !choiceOf(answering, one))
      ? by
      : undefined;
  const stop = useMutation({
    mutationKey: holding("team"),
    async mutationFn(sourceIds: string[]) {
      // Each one is whole by itself, so a failure leaves only the next ones.
      for (const [i, sourceId] of sourceIds.entries())
        await sendTeam({ type: "stop", sourceId }).catch((error: Error) => {
          throw i
            ? new Error(
                `${i} of ${sourceIds.length} projects stopped following ${name}. The next one did not: ${error.message}`,
              )
            : error;
        });
    },
    onError(error) {
      if (gone.current) notify(error.message, true);
    },
    onSettled: () => void refresh(),
  });
  const waits = busy || stop.isPending;
  return (
    <>
      <Dialog.Title>Delete {name}?</Dialog.Title>
      {followers.length > 0 ? (
        <>
          <p>
            {followers.length === 1
              ? `This project follows ${name}. Give it another team, or stop following, before you delete the team.`
              : `These projects follow ${name}. Give them another team, or stop following, before you delete the team.`}
          </p>
          <ul className="leaving" aria-label="Projects that follow">
            {followers.map((one) => (
              <li key={one}>{folderName(data, one)}</li>
            ))}
          </ul>
          <p>
            With <b>Stop following</b>, a project keeps the bots and the
            workflow that it has now.
            {answers && (
              <>
                {" "}
                You then answer its blocked agents, unless you chose something
                else there. Only the team says <b>{answererNames[answers]}</b>.
              </>
            )}
          </p>
        </>
      ) : (
        <p>
          No project follows it.{" "}
          {length
            ? `Its ${counted(length, "bot")} and its workflow go away.`
            : "Its workflow goes away."}{" "}
          No project changes.
        </p>
      )}
      {stop.error && (
        <p role="alert" className="failed">
          {stop.error.message}
        </p>
      )}
      <div className="team-buttons">
        <button className="secondary" disabled={waits} onClick={close}>
          Cancel
        </button>
        {followers.length > 0 ? (
          <>
            <button
              className="secondary"
              disabled={waits}
              onClick={() => stop.mutate(followers)}
            >
              {stop.isPending ? "Stopping…" : "Stop following"}
            </button>
            {others.length > 0 && (
              <button
                className="primary"
                disabled={waits}
                onClick={() =>
                  show({
                    ...{ kind: "followTeam", sourceIds: followers },
                    team: others[0].id,
                  })
                }
              >
                {followers.length === 1
                  ? "Give it another team"
                  : "Give them another team"}
              </button>
            )}
          </>
        ) : (
          <button
            className="secondary failed"
            disabled={waits}
            onClick={() =>
              ask({
                title: `Delete ${name}?`,
                request: { type: "remove", team: id },
                done() {
                  finish();
                  go("Teams");
                  report(`${name} deleted`);
                },
              })
            }
          >
            Delete team
          </button>
        )}
      </div>
    </>
  );
}

export const removeTeam: Popup<Props> = { Content: RemoveTeam };
