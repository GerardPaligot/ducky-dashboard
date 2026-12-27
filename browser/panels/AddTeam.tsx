import { Dialog } from "@base-ui/react/dialog";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { teamId } from "../../shared/schema/team.ts";
import { useCommenter } from "../components/Commenter.tsx";
import {
  CopiedBots,
  CopyActions,
  CopyAlerts,
  CopyNotes,
} from "../components/CopiedBots.tsx";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { addedNotice, useCopying, useTeamCopy } from "../lib/team.ts";
import { toolsOf } from "../lib/work.ts";

type Props = { project: DuckyProject };

// Copies My team to a project that is in Ducky already.
function AddTeam({ project }: Props) {
  const { data, show } = useDucky();
  const { name, repository, sourceId } = project;
  const { busy, failure, held, reset, send } = useCopying(addedNotice);
  const copy = useTeamCopy({
    ...{ from: teamId, to: sourceId, repository, held, failure },
  });
  const commenting = useCommenter(
    project.id,
    copy.copy.bots.some((b) => b.comments),
  );
  return (
    <>
      <Dialog.Title>Add my team</Dialog.Title>
      {!copy.arrived && (
        <p>
          {copy.whole
            ? `${name} gets a copy of these bots, their workflow and the number of reviewers. Change them there as you want.`
            : `Ducky adds only the bots whose kind is missing in ${name}. It changes neither its bots, nor its workflow, nor its number of reviewers.`}
        </p>
      )}
      <fieldset disabled={busy}>
        <CopiedBots
          copy={copy}
          tools={toolsOf(data, sourceId)}
          place={{ project: sourceId }}
          hidden={copy.arrived}
        />
        {!copy.arrived && <CopyNotes copy={copy} commenting={commenting} />}
        <CopyAlerts {...{ copy, failure }} onCheck={reset} />
        <CopyActions
          {...{ busy, copy, failure }}
          name="Add my team"
          close={() => show()}
          send={() => send(copy)}
        />
      </fieldset>
    </>
  );
}

export const addTeam: Popup<Props> = {
  className: "project-form launch-form",
  Content: AddTeam,
};
