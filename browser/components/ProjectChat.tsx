import { Menu } from "@base-ui/react/menu";
import { ChevronDown, CircleX, Hand, MessagesSquare } from "lucide-react";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { chatOf, type CurrentChat } from "../lib/chats.ts";
import { useDucky } from "../lib/ducky.ts";
import { appLink } from "../lib/work.ts";
import { type ChatStep } from "../panels/Chat.tsx";
import { useOpening } from "./AgentLink.tsx";

// The only place that says that the conversation needs the owner.
function signOf({ agent, state }: CurrentChat) {
  if (state.kind === "gone")
    return { Icon: CircleX, tone: "failed", text: "Gone" };
  if (state.kind === "unconfirmed")
    return { Icon: CircleX, tone: "waiting", text: "Not confirmed" };
  if (agent?.status === "waiting")
    return { Icon: Hand, tone: "waiting", text: "Waits for you" };
}

const steps: [ChatStep, string][] = [
  ["start", "Start a new one"],
  ["link", "Link another one"],
  ["unlink", "Unlink"],
];

// Opens the conversation of a project, or offers one.
export function ProjectChat({ project }: { project: DuckyProject }) {
  const { data, show } = useDucky();
  const opening = useOpening();
  const chat = chatOf(data, project.id);
  const ask = (step?: ChatStep) => show({ kind: "chat", project, step });
  const openable = chat?.problem ? undefined : chat?.agent;
  const link = openable && appLink(openable);
  const sign = chat && signOf(chat);
  const face = (
    <>
      <MessagesSquare />
      Project chat
      {sign && (
        <span className={"chat-sign " + sign.tone}>
          <sign.Icon />
          {sign.text}
        </span>
      )}
    </>
  );
  return (
    <div className="project-chat">
      {link ? (
        <a className="secondary" href={link}>
          {face}
        </a>
      ) : (
        <button
          className="secondary"
          disabled={opening.isPending}
          onClick={() => (openable ? opening.mutate(openable) : ask())}
        >
          {face}
        </button>
      )}
      {chat && (
        <Menu.Root>
          <Menu.Trigger
            className="secondary"
            aria-label="Change the project chat"
          >
            <ChevronDown />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner align="end" sideOffset={4}>
              <Menu.Popup className="menu">
                {steps.map(([step, text]) => (
                  <Menu.Item key={step} onClick={() => ask(step)}>
                    {text}
                  </Menu.Item>
                ))}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      )}
    </div>
  );
}
