import {
  eventRequest,
  eventsAnswer,
  eventSaved,
} from "../../shared/schema/events.ts";
import { notInDucky } from "../messages.ts";
import { ok, refuse, type Routes } from "../route.ts";

// What to correct, by the field that is wrong.
const wrong: Record<string, string> = {
  type: "The type must look like deploy.failed: small letters, numbers, dots and dashes, and 64 characters at most.",
  text: "The text must have 10 KB at most, without a zero byte.",
};

export const events: Routes = ({ events, projects }) => {
  const isLinked = (id: string | null) =>
    projects.list().some((p) => p.id === id);
  return [
    {
      method: "GET",
      path: "/api/events",
      answer({ query }) {
        const project = query.get("project");
        return project && isLinked(project)
          ? ok(eventsAnswer.parse({ events: events.list(project) }))
          : refuse(404, notInDucky);
      },
    },
    {
      method: "POST",
      path: "/api/events",
      touches: "ducky",
      // A script of this Mac sends it, never a page.
      access: { only: "mac", refusal: "Send an event on your Mac." },
      answer(call) {
        const { data, error } = eventRequest.safeParse(call.value);
        if (!data)
          return refuse(
            400,
            wrong[String(error.issues[0].path[0])] ??
              "Say the project, the type and the text of the event.",
          );
        if (!isLinked(data.project)) return refuse(404, notInDucky);
        call.failure = "The event was not saved. Try again.";
        return ok(eventSaved.parse({ ok: true, counted: events.save(data) }));
      },
    },
  ];
};
