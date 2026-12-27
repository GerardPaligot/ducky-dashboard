import { Dialog } from "@base-ui/react/dialog";
import { botsOf } from "../../shared/bots.ts";
import { type SourceProject } from "../../shared/schema/projects.ts";
import { teamId } from "../../shared/schema/team.ts";
import { teamName } from "../../shared/team.ts";
import { CopyForm } from "../components/CopiedBots.tsx";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { useCopying, useTeamCopy } from "../lib/team.ts";
import { toolsOf } from "../lib/work.ts";

type Props = { source: Pick<SourceProject, "id" | "name"> };

// Copies the bots and the workflow of a project to My team.
function AsTeam({ source }: Props) {
  const { data } = useDucky();
  const copying = useCopying(() => teamName + " saved");
  const copy = useTeamCopy({ ...copying, from: source.id, to: teamId });
  const replaced = copy.arrived ? [] : botsOf(copy.places.bots, teamId);
  return (
    <>
      <Dialog.Title>Use as my team</Dialog.Title>
      <p>
        {teamName} gets a copy of these bots, their workflow and the number of
        reviewers. {source.name} does not change. Remove from the instructions
        what fits only this project.
      </p>
      {replaced.length > 0 && (
        <p className="waiting">
          {teamName} already has bots. This copy replaces them:{" "}
          {new Intl.ListFormat("en").format(replaced.map((b) => b.name))}.
        </p>
      )}
      <CopyForm
        {...{ copy, copying }}
        tools={toolsOf(data, source.id)}
        place={{ project: source.id }}
        name={replaced.length ? "Replace my team" : "Use as my team"}
      />
    </>
  );
}

export const asTeam: Popup<Props> = {
  className: "project-form launch-form",
  Content: AsTeam,
};
