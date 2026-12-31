import { z } from "zod";

// The only code that builds or reads the name of a computer in front of a path or of the ID of
// an agent. This Mac has no name: its paths and IDs stay as they are.

const form = "computer-[0-9a-f]{8}";

export const computerId = z.string().regex(RegExp(`^${form}$`));

export type ComputerId = z.infer<typeof computerId>;

const placed = RegExp(`^(${form}):(/.*)$`, "s");
// `:` separates a path, but the ID of an agent cannot have it.
const agent = RegExp(`^(${form})_(.+)$`, "s");

const control = /\p{Cc}/u;

// `.` or `..` in a path. Node takes them away with `join`, also with the name of the computer
// in front of it, and what stays is a path of this Mac.
export const hasSteps = (path: string) =>
  path.split("/").some((part) => part === "." || part === "..");

const sure = (computer: ComputerId) => {
  if (!computerId.safeParse(computer).success)
    throw Error("This is not the ID of a computer.");
  return computer;
};

// A path that another computer gave. It must be absolute, because a place has no folder to
// start from.
export function placeOn(computer: ComputerId | undefined, path: string) {
  if (!computer) return path;
  if (!path.startsWith("/") || control.test(path) || hasSteps(path))
    throw Error("This is not a path of a computer.");
  return `${sure(computer)}:${path}`;
}

export function agentOn(computer: ComputerId | undefined, id: string) {
  if (!computer) return id;
  if (!id) throw Error("This agent has no ID.");
  return `${sure(computer)}_${id}`;
}

// The ID of an account that the owner chose on another computer has the same form. A plain one
// is an account of this Mac.
export const accountOn = agentOn;

// Undefined for this Mac, and for the host of a tool, which has another form.
export const computerOf = (placeOrAgent: string): ComputerId | undefined =>
  (placed.exec(placeOrAgent) ?? agent.exec(placeOrAgent))?.[1];

export const pathOf = (place: string) => placed.exec(place)?.[2] ?? place;

export const idOf = (id: string) => agent.exec(id)?.[2] ?? id;

// How a prompt calls the computer of the agent that reads it. It never has the name.
export const hereIn = (computer?: ComputerId) =>
  computer ? "this computer" : "this Mac";

// The same for the owner, with the name.
export const hereOn = (name?: string) => name ?? "this Mac";

// Whether it says where a folder is, on this Mac or on another computer.
export const isFolder = (place: string) =>
  place.startsWith("/") || placed.test(place);
