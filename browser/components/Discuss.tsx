import { MessagesSquare } from "lucide-react";
import { useContext } from "react";
import { type Proposal } from "../../shared/discuss.ts";
import { notNow } from "../../shared/ideas.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { onChat } from "../lib/clicking.ts";
import { useDucky } from "../lib/ducky.ts";
import { ShownContext } from "../lib/popup.ts";
import { projectProblem } from "../../shared/state/work.ts";
import { ClickNote } from "./ClickNotes.tsx";
import { assistantsOf, chatOf } from "./ToAssistant.tsx";
import { ActButton, Reason } from "./ui.tsx";

// Why no Assistant of the project can get a message now.
function problemIn(data: Snapshot, project: DuckyProject) {
  const team = assistantsOf(data, project);
  if (!team.length)
    return "This project has no Assistant. Add one in the Team tab.";
  const problem = projectProblem(project, data);
  if (problem) return problem;
  const reasons = team.map((bot) => {
    const chat = chatOf(data, project, bot);
    // A new conversation can take the place of one that is gone.
    if (!chat || chat.state.kind === "gone") return;
    return chat.lost ?? (chat.agent && notNow(chat.agent));
  });
  return reasons.every(Boolean) ? reasons[0] : undefined;
}

// Brings a proposal to an Assistant before the owner decides. It is only for the dialogs
// with the proposals of a project.
export function Discuss({ about, name }: { about: Proposal; name: string }) {
  const { data, show } = useDucky();
  const shown = useContext(ShownContext);
  if (
    shown?.kind !== "lesson" &&
    shown?.kind !== "garden" &&
    shown?.kind !== "compass"
  )
    return null;
  const { at, kind: from, projectId } = shown;
  const project = data.projects?.find((p) => p.id === projectId);
  if (!project) return null;
  const problem = problemIn(data, project);
  return (
    <>
      <ActButton
        className="secondary"
        aria-label={"Discuss " + name}
        off={problem}
        data-first={at === about.value.id || undefined}
        onClick={() => show({ kind: "discuss", projectId, about, from })}
      >
        <MessagesSquare />
        Discuss
      </ActButton>
      <Reason projectId={projectId}>{problem}</Reason>
    </>
  );
}

// A message that failed, or that nobody confirmed, in the dialog that covers the page.
export function DiscussNote({ projectId }: { projectId: string }) {
  const { data } = useDucky();
  const project = data.projects?.find((p) => p.id === projectId);
  const team = project ? assistantsOf(data, project) : [];
  return <ClickNote on={team.flatMap((bot) => onChat(projectId, bot.id))} />;
}
