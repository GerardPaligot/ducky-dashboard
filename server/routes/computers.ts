import { computerOf } from "../../shared/places.ts";
import {
  cloneRequest,
  computerCheckRequest,
  computerRequest,
  pairingOf,
  runsOnRequest,
  toolsOn,
  type ComputerList,
  type SavedComputer,
} from "../../shared/schema/computers.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { type Computers } from "../computers/index.ts";
import { reasonText } from "../computers/words.ts";
import { notInDucky } from "../messages.ts";
import { ok, refuse, type Routes } from "../route.ts";

// One device must not send the work of the Mac to another computer that it chose.
const access = {
  only: "mac",
  refusal: "Manage the other computers on your Mac.",
} as const;

const unknown = "This computer is not in Ducky any more.";

const stateOf = (computers: Computers, { id, name }: SavedComputer) => {
  const now = computers.link(id)?.state();
  if (!now) return { state: "off" as const };
  const { kind: state, reason } = now;
  // It can be ready while one of its tools is slow or does not answer.
  if (state === "ready") {
    const { reason, slow } = computers.shown().find((c) => c.id === id) ?? {};
    return { state, reason, slow };
  }
  return state === "connecting"
    ? { state }
    : { state, reason: reasonText(name, reason) };
};

export const computers: Routes = ({
  clones,
  projects,
  services,
  workThere,
}) => {
  const { checks, computers } = services;
  const missing = refuse(409, "This Ducky has no other computers.");
  return [
    {
      method: "GET",
      path: "/api/computers",
      async answer({ device }) {
        const saved = computers?.saved() ?? [];
        const [all, found] = await Promise.all([
          Promise.all(
            saved.map(async (computer) => {
              const { ssh, ...rest } = computer;
              const now = stateOf(computers!, computer);
              const lacks =
                now.state === "ready" && (await checks?.lacks(computer));
              return {
                ...rest,
                ...(!device && { ssh }),
                ...(lacks ? { state: "missing" as const } : now),
                items: await checks?.last(rest.id),
              };
            }),
          ),
          device ? undefined : checks?.pairings(),
        ]);
        return ok({
          ...{ computers: all, pairings: [] },
          ...found,
        } satisfies ComputerList);
      },
    },
    {
      method: "POST",
      path: "/api/computers",
      access,
      touches: "everything",
      answer({ value }) {
        const { data } = computerRequest.safeParse(value);
        if (!data)
          return refuse(
            400,
            "Enter a name, the SSH name without spaces, and a tool to turn it on.",
          );
        if (!computers) return missing;
        const all = computers.saved();
        const known = all.find((c) => c.id === data.id);
        if (data.id && !known) return refuse(404, unknown);
        const others = all.filter((c) => c !== known);
        const lower = (text: string) => text.toLowerCase();
        if (others.some((c) => lower(c.name) === lower(data.name)))
          return refuse(409, "Another computer already has this name.");
        if (
          others.some(
            (c) =>
              c.ssh === data.ssh ||
              (pairingOf(data) && pairingOf(c) === pairingOf(data)),
          )
        )
          return refuse(409, "This computer is already in Ducky.");
        if (known?.on) {
          // Another address can be another computer, where nothing of the work is.
          const [was, is] = [known, data].map(pairingOf);
          const isSame =
            data.on && data.ssh === known.ssh && (!was || !is || was === is);
          const stays = isSame ? toolsOn(data) : [];
          const lost = toolsOn(known).filter(
            (tool) => !stays.includes(tool),
          ) as OrchestratorId[];
          for (const tool of lost) {
            const work = workThere(known.id, tool);
            if (work)
              return refuse(
                409,
                `${orchestratorNames[tool]} on ${known.name} still has work of Ducky: ${work}. End it first. Nothing was changed.`,
              );
          }
        }
        // The owner turns a new one on after reading what it can do.
        const next: SavedComputer = known
          ? { ...data, id: known.id }
          : {
              ...{ ...data, on: false },
              id: "computer-" + crypto.randomUUID().slice(0, 8),
            };
        computers.change((now) =>
          known
            ? now.map((c) => (c.id === next.id ? next : c))
            : [...now, next],
        );
        return ok({ id: next.id });
      },
    },
    {
      method: "POST",
      path: "/api/computers/check",
      access,
      touches: "everything",
      async answer({ value }) {
        const { data } = computerCheckRequest.safeParse(value);
        if (!data) return refuse(400, "Choose a computer.");
        if (!computers?.saved().some((c) => c.id === data.id))
          return refuse(404, unknown);
        const items = await checks!.check(data.id);
        if (!items) return refuse(409, "Turn on this computer first.");
        if (!items.every((i) => i.ok)) return ok({ items });
        // A tool that was turned on later does not know the projects there yet.
        const problems = await clones!.joinAll(data.id);
        if (!problems.length) return ok({ items });
        const help = problems.join(" ");
        checks!.note(data.id, { what: "Projects", ok: false, help });
        return ok({ items: await checks!.last(data.id) });
      },
    },
    {
      method: "POST",
      path: "/api/computers/clone",
      access,
      touches: "everything",
      async answer(call) {
        const { data } = cloneRequest.safeParse(call.value);
        if (!data) return refuse(400, "Choose a project and a computer.");
        const project = projects.list().find((p) => p.id === data.projectId);
        if (!project) return refuse(403, notInDucky);
        if (!clones) return missing;
        call.failure =
          "Ducky could not bring the project there. Check the computer, then try again.";
        const root = await clones.bring(project, data.computer, data.folder);
        return ok({ root });
      },
    },
    {
      method: "POST",
      path: "/api/computers/runs-on",
      touches: "everything",
      answer({ value }) {
        const { data } = runsOnRequest.safeParse(value);
        if (!data) return refuse(400, "Choose a project and a computer.");
        const { computer, sourceId } = data;
        if (!projects.enabled().has(sourceId)) return refuse(403, notInDucky);
        if (!computer && computerOf(sourceId))
          return refuse(
            409,
            "This project has no folder on this Mac. Add it from its folder here.",
          );
        const has = projects
          .checkoutsOf(sourceId)
          .some((c) => c.computer === computer);
        if (computer && !has)
          return refuse(409, "Bring this project to that computer first.");
        projects.runOn(sourceId, computer);
        return ok();
      },
    },
  ];
};
