import { placeOn, type ComputerId } from "../../../shared/places.ts";
import {
  pairingOf,
  toolsOn,
  type CloneRequest,
  type ComputerList,
  type ComputerRequest,
  type RunsOnRequest,
} from "../../../shared/schema/computers.ts";
import { type OrchestratorId } from "../../../shared/schema/tools.ts";
import * as sample from "../data/computers.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { settle } from "../starts.ts";
import { change, read } from "../state.ts";
import { projectOf } from "./projects.ts";

type Computer = ComputerList["computers"][number];

let list = sample.saved;

// One of the demo never answers. An added one does, as the first one.
const silent = sample.saved[1].id;

const stateOf = ({ id, on }: Pick<Computer, "id" | "on">) =>
  !on ? "off" : id === silent ? "away" : "ready";

// Every page has only those that are on.
const show = () =>
  change((old) =>
    settle({
      ...old,
      computers: list
        .filter((c) => c.on)
        .map((c) => ({
          ...old.computers?.find((known) => known.id === c.id),
          ...{ id: c.id, name: c.name },
          state: c.id === silent ? "away" : "ready",
          tools: toolsOn(c) as OrchestratorId[],
        })),
      checkouts: old.checkouts?.map((c) => ({
        ...c,
        name: list.find((known) => known.id === c.computer)!.name,
      })),
    }),
  );

function save(request: ComputerRequest) {
  const known = list.find((c) => c.id === request.id);
  const lower = (text: string) => text.toLowerCase();
  const others = list.filter((c) => c !== known);
  if (others.some((c) => lower(c.name) === lower(request.name)))
    throw new Refusal(409, "Another computer already has this name.");
  if (others.some((c) => c.ssh === request.ssh))
    throw new Refusal(409, "This computer is already in Ducky.");
  if (known?.on && !request.on && works(known.id))
    throw new Refusal(
      409,
      `Paseo on ${known.name} still has work of Ducky. End it first. Nothing was changed.`,
    );
  const { id = "computer-" + crypto.randomUUID().slice(0, 8), ...rest } =
    request;
  const on = !!known && request.on;
  const next: Computer = {
    ...{ ...rest, id, on, state: stateOf({ id, on }) },
    ...(on && { reason: known.reason, items: known.items }),
  };
  list = known ? list.map((c) => (c === known ? next : c)) : [...list, next];
  show();
  return { id };
}

const works = (id: ComputerId) =>
  read().assignments!.some((a) => a.computer === id);

const nameOf = (id: ComputerId) => list.find((c) => c.id === id)!.name;

function check(id: ComputerId) {
  const computer = list.find((c) => c.id === id);
  if (!computer?.on) throw new Refusal(409, "Turn on this computer first.");
  const items =
    id === silent
      ? [{ what: "Connection", ok: false, help: computer.reason }]
      : sample.saved[0].items;
  list = list.map((c) => (c === computer ? { ...c, items } : c));
  return { items };
}

function clone({ computer, folder, projectId }: CloneRequest) {
  const { name, sourceId } = projectOf(projectId);
  if (computer === silent)
    throw new Refusal(
      502,
      `${nameOf(computer)} does not answer. Check the computer, then try again.`,
    );
  const path = folder?.replace(/^~/, "") ?? "/ducky/" + name.toLowerCase();
  const added = {
    ...sample.checkoutOn(
      { id: computer, name: nameOf(computer) },
      sourceId,
      "",
    ),
    root: placeOn(
      computer,
      folder?.startsWith("/") ? folder : sample.homeThere + path,
    ),
  };
  change((old) => ({ ...old, checkouts: [...(old.checkouts ?? []), added] }));
  return { root: added.root };
}

const runOn = ({ computer, sourceId }: RunsOnRequest) =>
  change((old) => ({
    ...old,
    checkouts: old.checkouts?.map((c) =>
      c.home === sourceId ? { ...c, runs: c.computer === computer } : c,
    ),
  }));

export const computers: Route[] = [
  {
    method: "GET",
    path: "/api/computers",
    answer: (): ComputerList => ({
      computers: list,
      pairings: sample.pairings.filter(
        (p) => !list.some((c) => pairingOf(c) === p.id),
      ),
    }),
  },
  {
    method: "POST",
    path: "/api/computers",
    answer: ({ value }: Call<ComputerRequest>) => save(value),
  },
  {
    method: "POST",
    path: "/api/computers/check",
    answer: ({ value }: Call<{ id: ComputerId }>) => check(value.id),
  },
  {
    method: "POST",
    path: "/api/computers/clone",
    answer: ({ value }: Call<CloneRequest>) => clone(value),
  },
  {
    method: "POST",
    path: "/api/computers/runs-on",
    answer: ({ value }: Call<RunsOnRequest>) => runOn(value),
  },
];
