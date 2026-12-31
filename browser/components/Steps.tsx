import {
  Circle,
  CircleCheck,
  CircleDot,
  CircleMinus,
  CirclePause,
} from "lucide-react";
import { type ReactNode } from "react";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { author } from "../../shared/schema/workflows.ts";
import { stepWords } from "../../shared/state/design-steps.ts";
import { authorName } from "../../shared/workflows-words.ts";
import { useDucky } from "../lib/ducky.ts";
import { BotTag } from "./BotTag.tsx";

export const states = {
  done: { icon: CircleCheck, tone: "passed", label: stepWords.done },
  now: { icon: CircleDot, tone: "running", label: stepWords.now },
  next: { icon: Circle, tone: "idle", label: stepWords.next },
  skipped: { icon: CircleMinus, tone: "idle", label: stepWords.skipped },
  stopped: { icon: CirclePause, tone: "waiting", label: stepWords.stopped },
};

// Its agent ended with something that only the owner can take care of.
export const needsYou = { ...states.stopped, label: stepWords.you };

export type Look = Pick<typeof needsYou, "icon" | "tone" | "label">;

// Who does a step. A bot that was deleted keeps its name.
export function StepBot({ by, use }: { by?: string; use?: ProfileId }) {
  const { data } = useDucky();
  if (by === "you") return "You";
  if (by === author) return authorName;
  if (!by) return "An agent without a bot";
  const bot = data.bots?.find((b) => b.id === by);
  return bot ? <BotTag bot={bot} use={use} /> : "A bot that was deleted";
}

// One step of a task, and where it is.
export function StepRow({
  children,
  look: { icon: Icon, label, tone },
  title,
}: {
  children: ReactNode;
  look: Look;
  title: string;
}) {
  return (
    <li>
      <Icon className={tone} aria-hidden />
      <span>
        <b>{title}</b>
        {children}
      </span>
      <span className={tone}>{label}</span>
    </li>
  );
}
