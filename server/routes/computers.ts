import { computerOf } from "../../shared/places.ts";
import {
  cloneRequest,
  computerCheckRequest,
  computerRequest,
  noSsh,
  pairingOf,
  runsOnRequest,
  sameWay,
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
  const pairings = () =>
    services.relay?.look().pairings.filter((p) => p.kind === "run") ?? [];
  // The first of these tools that still has work there, with that work.
  const workOn = ({ id }: SavedComputer, tools: OrchestratorId[]) => {
    for (const tool of tools) {
      const work = workThere(id, tool);
      if (work) return { tool, work };
    }
  };
  return [
    {
      method: "GET",
      path: "/api/computers",
      async answer({ device }) {
        const saved = computers?.saved() ?? [];
        const [all, found] = await Promise.all([
          Promise.all(
            saved.map(async (computer) => {
              const { pairing, ssh, ...rest } = computer;
              const now = stateOf(computers!, computer);
              const lacks =
                now.state === "ready" && (await checks?.lacks(computer));
              return {
                ...rest,
                ...(!device && { pairing }),
                ...(!device && ssh !== noSsh && { ssh }),
                ...(lacks ? { state: "missing" as const } : now),
                items: await checks?.last(rest.id),
              };
            }),
          ),
          device ? undefined : checks?.pairings(),
        ]);
        return ok({
          ...{ computers: all, pairings: [] },
          joined: device
            ? []
            : pairings()
                .filter(({ id }) => !saved.some((c) => c.pairing === id))
                .map(({ id, isHere, name }) => ({
                  ...{ pairing: id, name, isHere },
                })),
          ...found,
        } satisfies ComputerList);
      },
    },
    {
      method: "POST",
      path: "/api/computers",
      access,
      touches: "everything",
      async answer({ value }) {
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
        // The page has no SSH name for a computer that never had one, so only `next` is compared
        // and saved.
        const next: SavedComputer = {
          ...data,
          id: known?.id ?? "computer-" + crypto.randomUUID().slice(0, 8),
          ssh: data.ssh ?? known?.ssh ?? noSsh,
        };
        const { name, pairing } = next;
        const lower = (text: string) => text.toLowerCase();
        const isTaken = (c: SavedComputer) =>
          pairing ? c.pairing === pairing : !c.pairing && c.ssh === next.ssh;
        const window = pairingOf(next);
        // Why another computer, as they are now, does not let this one be saved.
        const clash = () => {
          const others = computers.saved().filter((c) => c.id !== next.id);
          if (others.some((c) => lower(c.name) === lower(name)))
            return "Another computer already has this name.";
          if (
            others.some(
              (c) => isTaken(c) || (window && pairingOf(c) === window),
            )
          )
            return "This computer is already in Ducky.";
        };
        if (!pairing && next.ssh === noSsh)
          return refuse(400, "Enter the SSH name of this computer.");
        const isNeeded = pairing !== known?.pairing || (next.on && !known?.on);
        if (pairing && isNeeded && !pairings().some((p) => p.id === pairing))
          return refuse(
            409,
            "This computer is not paired any more. Join it again.",
          );
        const problem = clash();
        if (problem) return refuse(409, problem);
        // The owner turns a new one on after reading what it can do. The card of one that
        // joined already said it.
        if (!known && !pairing) next.on = false;
        if (known) {
          // Another way can lead to another computer, where nothing of the work is.
          const isSameWay = sameWay(known, next);
          let isProven = false;
          if (
            !isSameWay &&
            (known.pairing || pairing) &&
            (projects.checkouts().some((c) => c.computer === known.id) ||
              workOn(known, toolsOn(known)))
          ) {
            const knows = await computers.knows(next);
            if (knows === undefined)
              return refuse(
                409,
                `${name} does not answer this way now. Nothing was changed.`,
              );
            if (!knows)
              return refuse(
                409,
                "This is another computer or another account than before. Nothing was changed.",
              );
            const now = computers.saved().find((c) => c.id === known.id);
            if (JSON.stringify(now) !== JSON.stringify(known))
              return refuse(
                409,
                "This computer was changed at the same time. Nothing was changed.",
              );
            const newProblem = clash();
            if (newProblem) return refuse(409, newProblem);
            isProven = true;
          }
          const [was, is] = [known, next].map(pairingOf);
          const isSame = (isSameWay || isProven) && (!was || !is || was === is);
          const turnsOff = known.on && !next.on;
          // A joined computer can always be turned off, and its work waits.
          const keeps = isSame && (!turnsOff || !!known.pairing);
          const stays = keeps ? toolsOn(next) : [];
          const lost = workOn(
            known,
            toolsOn(known).filter((tool) => !stays.includes(tool)),
          );
          if (lost)
            return refuse(
              409,
              `${orchestratorNames[lost.tool]} on ${known.name} still has work of Ducky: ${lost.work}. End it first. Nothing was changed.`,
            );
        }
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
