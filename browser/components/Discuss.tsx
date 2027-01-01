import { MessagesSquare } from "lucide-react";
import { useContext } from "react";
import { type Proposal } from "../../shared/discuss.ts";
import { notNow } from "../../shared/ideas.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { onChat } from "../lib/clicking.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Overlay } from "../lib/navigation.ts";
import { ShownContext, type Proposals } from "../lib/popup.ts";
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

// The dialog to come back to. Undefined in one without proposals.
function homeOf(shown?: Overlay): Proposals | undefined {
  switch (shown?.kind) {
    case "lesson":
    case "garden":
    case "compass":
      return { kind: shown.kind, projectId: shown.projectId };
    case "teamLesson":
      return { kind: shown.kind, id: shown.id, team: shown.team };
  }
}

// Brings a proposal to an Assistant of the project before the owner decides. It is only for
// the dialogs with proposals.
export function Discuss({
  about,
  name,
  projectId: given,
}: {
  about: Proposal;
  name: string;
  // For a dialog that is not of one project.
  projectId?: string;
}) {
  const { data, show } = useDucky();
  const shown = useContext(ShownContext);
  const from = homeOf(shown);
  const projectId =
    given ?? (from && "projectId" in from ? from.projectId : undefined);
  if (!from || !projectId) return null;
  const at = shown && "at" in shown ? shown.at : undefined;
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
