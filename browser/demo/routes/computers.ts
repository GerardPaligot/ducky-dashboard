import { placeOn, type ComputerId } from "../../../shared/places.ts";
import {
  computerRequest,
  pairingOf,
  sameWay,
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
import { joined } from "./relay.ts";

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

function save(given: ComputerRequest) {
  // As the service, which refuses what a request does not have.
  const { data: request } = computerRequest.safeParse(given);
  if (!request)
    throw new Refusal(
      400,
      "Enter a name, the SSH name without spaces, and a tool to turn it on.",
    );
  const known = list.find((c) => c.id === request.id);
  const lower = (text: string) => text.toLowerCase();
  const others = list.filter((c) => c !== known);
  if (others.some((c) => lower(c.name) === lower(request.name)))
    throw new Refusal(409, "Another computer already has this name.");
  const { pairing } = request;
  const ssh = request.ssh ?? known?.ssh;
  if (
    others.some((c) => (pairing ? c.pairing === pairing : ssh && c.ssh === ssh))
  )
    throw new Refusal(409, "This computer is already in Ducky.");
  const isSame = !known || sameWay(known, { pairing, ssh });
  if (
    known &&
    !isSame &&
    has(known.id) &&
    (known.id === silent || (pairing && pairing !== sample.pairingThere))
  )
    throw new Refusal(
      409,
      "This is another computer or another account than before. Nothing was changed.",
    );
  // The work of one that joined waits until it is on again.
  const turnsOff = known?.on && !request.on && !known.pairing;
  if (known && (turnsOff || !request.paseo) && works(known.id))
    throw new Refusal(
      409,
      `Paseo on ${known.name} still has work of Ducky. End it first. Nothing was changed.`,
    );
  const { id = "computer-" + crypto.randomUUID().slice(0, 8), ...rest } =
    request;
  const on = (!!known || !!pairing) && request.on;
  const next: Computer = {
    ...{ ...rest, ssh, id, on, state: stateOf({ id, on }) },
    ...(on && { reason: known?.reason, items: known?.items }),
  };
  list = known ? list.map((c) => (c === known ? next : c)) : [...list, next];
  show();
  return { id };
}

const works = (id: ComputerId) =>
  read().assignments!.some((a) => a.computer === id);

// A folder of a project, or work.
const has = (id: ComputerId) =>
  works(id) || !!read().checkouts?.some((c) => c.computer === id);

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
      joined: joined()
        .filter((p) => !list.some((c) => c.pairing === p.id))
        .map(({ id, isHere, name }) => ({ pairing: id, name, isHere })),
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
