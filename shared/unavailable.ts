import { codeName } from "../services/index.ts";
import { type UnavailableProject } from "./schema/projects.ts";

export type Reason = UnavailableProject["reason"];

// What Git answered about the origin of a checkout. An address can hold a password, so
// only the name of a repository is kept of it.
export type Address =
  | { kind: "known"; repository: string }
  // Not one that a service of Ducky has.
  | { kind: "other" }
  | { kind: "none" };

const readAs = (address?: Address) =>
  !address
    ? "The agent tool does not list the folder of this project as a Git folder"
    : address.kind === "known"
      ? `Git says that the ${codeName(address.repository)} repository of this project is ${address.repository}`
      : address.kind === "other"
        ? `Git gave an address that is not on ${codeName()} for this project`
        : "Git gave no address for this project";

// Why a linked project cannot be used, and what the owner can do about it.
export function whyUnavailable(
  reason: Reason,
  linked = "",
  // Absent when Git was not asked.
  address?: Address,
): { fact: string; help: string } {
  switch (reason) {
    case "removed":
      return {
        fact: "It is not in Ducky any more.",
        help: "Choose Add project and its folder to get it back.",
      };
    case "workspace":
      return {
        fact: "The workspace of this project is gone: the agent tools answered, and none knows it.",
        help: "Choose Add project to link its tasks to another workspace.",
      };
    case "name":
      return {
        fact: "Several projects in the agent tool have the same name, so Ducky cannot tell which one has the workspace of this project.",
        help: "Rename one there.",
      };
    case "repository":
      return {
        fact: `${readAs(address)}, and you linked ${linked}.`,
        help: "Check the origin of its checkout and set it back, or choose Add project to link its tasks again.",
      };
  }
}
