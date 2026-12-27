import { Dialog } from "@base-ui/react/dialog";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { teamId } from "../../shared/schema/team.ts";
import { useCommenter } from "../components/Commenter.tsx";
import { CopyForm } from "../components/CopiedBots.tsx";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { addedNotice, useCopying, useTeamCopy } from "../lib/team.ts";
import { toolsOf } from "../lib/work.ts";

type Props = { project: DuckyProject };

// Copies My team to a project that is in Ducky already.
function AddTeam({ project }: Props) {
  const { data } = useDucky();
  const { name, repository, sourceId } = project;
  const copying = useCopying(addedNotice);
  const copy = useTeamCopy({
    ...{ ...copying, from: teamId, to: sourceId, repository },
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
      <CopyForm
        {...{ copy, copying, commenting }}
        tools={toolsOf(data, sourceId)}
        place={{ project: sourceId }}
        name="Add my team"
      />
    </>
  );
}

export const addTeam: Popup<Props> = {
  className: "project-form launch-form",
  Content: AddTeam,
};
