import { Dialog } from "@base-ui/react/dialog";
import {
  askProposal,
  nameOfProposal,
  type Proposal,
  questionLimit,
} from "../../shared/discuss.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { useOpening } from "../components/AgentLink.tsx";
import { ToAssistant } from "../components/ToAssistant.tsx";
import { openProblem } from "../lib/chats.ts";
import { remote } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useKept } from "../lib/forms.ts";
import { type Popup } from "../lib/popup.ts";
import { appLink } from "../../shared/state/work.ts";

type Props = {
  projectId: string;
  about: Proposal;
  // The dialog with the proposals, to show again.
  from: "lesson" | "garden" | "compass";
};

function DiscussPanel(props: Props) {
  const { data } = useDucky();
  const project = data.projects?.find((p) => p.id === props.projectId);
  return project ? (
    <Question {...props} project={project} />
  ) : (
    <>
      <Dialog.Title>Discuss a proposal</Dialog.Title>
      <p>This project is not in Ducky any more.</p>
    </>
  );
}

function Question({ project, ...props }: Props & { project: DuckyProject }) {
  const { data } = useDucky();
  const opening = useOpening();
  const [question, setQuestion] = useKept("question", "", { text: true });
  // Only a conversation that was open. The tool lists a new one a moment later.
  function arrived(agent?: Agent) {
    if (!agent) return;
    const link = appLink(agent);
    if (link) location.assign(link);
    else if (agent.canOpen && !remote) opening.mutate(agent);
    else return `Sent. ${openProblem(agent, data) ?? ""}`.trim();
    return `Sent to the conversation in ${orchestratorNames[agent.orchestrator]}`;
  }
  return (
    <ToAssistant
      project={project}
      about={{
        title: "Discuss a proposal",
        subject: nameOfProposal(props.about),
        field: (
          <label>
            Your question (optional)
            <textarea
              data-first
              placeholder="What do you want to know about it?"
              value={question}
              maxLength={questionLimit}
              onChange={(e) => setQuestion(e.target.value)}
            />
          </label>
        ),
        instructions: askProposal(props.about, question),
        ready: true,
        again: { kind: "discuss", ...props },
        sendName: "Send to the Assistant",
        arrived,
      }}
    />
  );
}

export const discuss: Popup<Props> = {
  back: ({ about, from, projectId }) => ({
    ...{ kind: from, projectId, at: about.value.id },
  }),
  form: ({ about, projectId }) => `discuss:${projectId}:${about.value.id}`,
  className: "project-form launch-form",
  Content: DiscussPanel,
};
