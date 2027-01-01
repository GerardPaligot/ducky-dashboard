import { type GardenRequest } from "../../shared/schema/garden.ts";
import { type LessonRequest } from "../../shared/schema/lessons.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { unsureText } from "../lib/click-words.ts";
import { useClick, useClicks, useFailed, useOff } from "../lib/clicking.ts";
import { type Act } from "../lib/clicks.ts";
import { useDucky } from "../lib/ducky.ts";
import { projectHash } from "../../shared/page-address.ts";
import { useNoted } from "./ClickNotes.tsx";

type Requests = { lesson: LessonRequest; garden: GardenRequest };

type Kind = keyof Requests;

const keyOf: Record<Kind, (projectId: string, data: Snapshot) => string> = {
  lesson: (projectId, { lessons }) =>
    "Lesson:" +
    (lessons?.list.find((l) => l.projectId === projectId)?.id ?? projectId),
  garden: (projectId) => "Garden:" + projectId,
};

// Changes what an agent proposes for a project. Its place shows `failed`.
export function useChange<Name extends Kind>(
  kind: Name,
  projectId: string,
  notice: (request: Requests[Name]) => string,
) {
  const { data } = useDucky();
  const act = useClick();
  // One after the other, so that a quick second choice is not lost.
  const scope = `${kind} ${projectId}`;
  const on = [keyOf[kind](projectId, data)];
  const off = useOff(on);
  const sending = useClicks().some(
    ({ phase, scope: of }) =>
      of === scope && (phase === "doing" || phase === "checking"),
  );
  const missed = useFailed({ scope });
  useNoted(missed?.id);
  const title =
    data.projects?.find((p) => p.id === projectId)?.name ?? "Project";
  return {
    // With the choices that are being saved, so that a control shows them at once.
    now: data,
    busy: !!off || sending,
    failed: missed && {
      request: missed.request as Requests[Name],
      reason:
        missed.phase === "unsure"
          ? unsureText(title, missed.reason)
          : (missed.reason ?? "Nothing was changed."),
    },
    act: (request: Requests[Name], saved?: () => void) =>
      void act({
        ...{ kind, request, title, on, scope },
        again: { hash: projectHash(projectId, { tab: "workflow" }) },
        said() {
          saved?.();
          return notice(request);
        },
      } as Act),
  };
}
