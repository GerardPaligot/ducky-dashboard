import { setupPart } from "../../shared/schema/setup.ts";
import { type Access } from "../access.ts";
import { notInDucky } from "../messages.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { readSetup } from "../setup/reads.ts";

// Only for the command, on the computer of Ducky. A paired device and a bot get nothing.
const access: Access = {
  only: "mac",
  refusal: "Use the command on your Mac.",
};

export const setup: Routes = (ducky) => [
  {
    method: "GET",
    path: "/api/setup/:part",
    access,
    async answer({ params, query }) {
      const { data: part } = setupPart.safeParse(params.part);
      if (!part) return refuse(404, "Ducky has no such part of its setup.");
      const id = query.get("project") ?? undefined;
      const project = ducky.projects.list().find((p) => p.id === id);
      if (id !== undefined && !project) return refuse(403, notInDucky);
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
