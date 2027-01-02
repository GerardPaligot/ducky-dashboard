import { setupPart } from "../../shared/schema/setup.ts";
import { type Access } from "../access.ts";
import { type Context } from "../context.ts";
import { Refusal } from "../refusal.ts";
import { notInDucky } from "../messages.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { applyRequest } from "../../shared/schema/setup-file.ts";
import { applySetup } from "../setup/apply.ts";
import { exportSetup } from "../setup/file.ts";
import { placeAsked, readSetup } from "../setup/reads.ts";

// Only for the command, on the computer of Ducky. A paired device and a bot get nothing.
const access: Access = {
  only: "mac",
  refusal: "Use the command on your Mac.",
};

function projectIn({ projects }: Context, query: URLSearchParams) {
  const id = query.get("project");
  const project = projects.list().find((p) => p.id === id);
  if (id !== null && !project) throw new Refusal(403, notInDucky);
  return project;
}

export const setup: Routes = (ducky) => [
  {
    method: "GET",
    path: "/api/setup/export",
    access,
    async answer({ query }) {
      const project = projectIn(ducky, query);
      const team = query.get("team") ?? undefined;
      const { sourceId } = placeAsked(ducky, project, team);
      return ok(await exportSetup(ducky, sourceId));
    },
  },
  {
    method: "POST",
    path: "/api/setup/apply",
    access,
    touches: "everything",
    answer({ value }) {
      const { data } = applyRequest.safeParse(value);
      return data
        ? applySetup(ducky, data)
        : refuse(400, "Apply a setup file with ducky setup apply <file>.");
    },
  },
  {
    method: "GET",
    path: "/api/setup/:part",
    access,
    async answer({ params, query }) {
      const { data: part } = setupPart.safeParse(params.part);
      if (!part) return refuse(404, "Ducky has no such part of its setup.");
      const project = projectIn(ducky, query);
      return ok(
        await readSetup(ducky, part, {
          project,
          team: query.get("team") ?? undefined,
          name: query.get("name") ?? undefined,
        }),
      );
    },
  },
];
