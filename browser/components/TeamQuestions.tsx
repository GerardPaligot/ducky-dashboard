import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useRef, useState, type ReactNode } from "react";
import { outcomeOf } from "../../shared/follow.ts";
import { type TeamRequest } from "../../shared/schema/team.ts";
import { isHeld } from "../lib/client.ts";
import { useDucky } from "../lib/ducky.ts";
import { groupsOf } from "../../shared/state/effects.ts";
import { type Question } from "../lib/effects.ts";
import { factsOf } from "../../shared/state/follow.ts";
import { AskContext, useTeamSend, type Confirm } from "../lib/team.ts";
import { TeamEffects } from "./TeamEffects.tsx";

// A question, and what the page showed for it. This stays as it was when something
// changes meanwhile, so Ducky then asks again.
type Asked = {
  question: Question;
  // Absent when it is sent without a question.
  open: boolean;
  shown?: Pick<Confirm, "changed" | "projects" | "seen">;
  // Why it cannot go to all the projects.
  problem?: string;
};

// The owner is at the end of a list that can be long.
const reveal = (el: HTMLElement | null) =>
  el?.scrollIntoView({ block: "center" });

type Sure = Exclude<TeamRequest, { seen?: string }>;

// These have nothing to confirm.
const isSure = (request: TeamRequest): request is Sure =>
  !["all", "follow", "set", "update"].includes(request.type);

// Asks what the owner decides about a team, over the page or over the dialog on screen.
export function TeamQuestions({ children }: { children: ReactNode }) {
  const { data } = useDucky();
  const [asked, setAsked] = useState<Asked>();
  const popup = useRef<HTMLDivElement>(null);
  const change = useTeamSend({
    ask: (shown) =>
      setAsked(
        (old) => old && { ...old, shown, open: true, problem: undefined },
      ),
    done() {
      setAsked(undefined);
      asked?.question.done?.();
    },
  });
  const { error, isPending: busy } = change;
  const send = (request: TeamRequest, seen?: string) =>
    change.mutate(isSure(request) ? request : { ...request, seen });
  function ask(question: Question) {
    if (isHeld("team")) return;
    const { request, seen, text } = question;
    const outcome = outcomeOf(request, data, factsOf(data));
    const [shown, problem] =
      "problem" in outcome ? [undefined, outcome.problem] : [outcome];
    const open = !seen && (!shown || shown.asks || !!text);
    change.reset();
    setAsked({ question, open, shown, problem });
    if (!open) send(request, seen ?? shown?.seen);
  }
  const { open, problem, question, shown } = asked ?? {};
  const { changed, projects = [], seen } = shown ?? {};
  const { action, here, request, text, title } = question ?? {};
  const count = groupsOf(projects, data).flatMap((g) => g.names).length;
  return (
    <AskContext value={{ ask, busy }}>
      {children}
      <AlertDialog.Root
        open={!!asked && (open || !!error)}
        onOpenChange={(open) => {
          if (!open && !busy) setAsked(undefined);
        }}
      >
        <AlertDialog.Portal>
          <AlertDialog.Backdrop className="backdrop" forceRender />
          <AlertDialog.Popup
            ref={popup}
            className="popup team-question"
            // Its first button is below a list that can be long.
            initialFocus={popup}
          >
            <AlertDialog.Title>{title}</AlertDialog.Title>
            {changed && (
              <p key={seen} ref={reveal} role="alert" className="waiting">
                This is different from what you saw, so nothing was changed yet.
                Check it again.
              </p>
            )}
            {text && <p>{text}</p>}
            {problem ? (
              <p role="alert" className="failed">
                {problem}
              </p>
            ) : (
              !text && <TeamEffects projects={projects} />
            )}
            {here && (
              <p>
                <b>{here.action}.</b> {here.text}
              </p>
            )}
            {error && (
              <p role="alert" className="failed">
                {error.message}
              </p>
            )}
            <div className="team-buttons">
              <AlertDialog.Close className="secondary" disabled={busy}>
                Cancel
              </AlertDialog.Close>
              {here && (
                <button
                  className={problem ? "primary" : "secondary"}
                  disabled={busy}
                  onClick={() => send(here.request)}
                >
                  {here.action}
                </button>
              )}
              {request && !problem && (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => send(request, seen)}
                >
                  {action ??
                    (count
                      ? `Update ${count} ${count === 1 ? "project" : "projects"}`
                      : "Save")}
                </button>
              )}
            </div>
          </AlertDialog.Popup>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </AskContext>
  );
}
