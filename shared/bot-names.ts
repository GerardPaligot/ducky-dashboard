// The first names of the bots. Until #290, the first bot of a kind had the name of the kind,
// and the owner can give the new names to those that still have it.
import { botsOf, namesake, nameTaken, plain } from "./bots.ts";
import { type Bot, type BotRequest } from "./schema/bots.ts";
import { kindOf } from "./schema/kinds.ts";
import { isTeamId, type Following, type TeamEdit } from "./schema/team.ts";
import { type Places } from "./team.ts";

type RenameRequest = Extract<BotRequest, { type: "rename" }>;

export type Rename = RenameRequest["names"][number];

// Whether an edit only gives new first names. The open conversations then keep their titles.
export const isRename = (edit: TeamEdit) =>
  edit.on === "bots" && edit.request.type === "rename";

// This name, with the first number that makes it free.
export function freeName(first: string, taken: string[]) {
  const used = new Set(taken.map(plain));
  let name = first;
  for (let n = 2; used.has(plain(name)); n++) name = `${first} ${n}`;
  return name;
}

// 1 for a name that Ducky gives, and n for one with the number n.
function numberOf(name: string, first: string) {
  if (name === first) return 1;
  if (!name.startsWith(first + " ")) return;
  const number = name.slice(first.length + 1);
  return /^([2-9]|[1-9]\d+)$/.test(number) ? Number(number) : undefined;
}

// The number of a bot whose name comes from Ducky, before or after the new names.
export function usualNumber({ name, kind }: Pick<Bot, "name" | "kind">) {
  const of = kindOf(kind);
  return numberOf(name, of.name) ?? numberOf(name, of.firstName);
}

// Where the owner answers for the bots of this place. A project that follows a team gets
// its names from there.
export const offerPlace = (sourceId: string, follows: Following[] = []) =>
  follows.find((f) => f.sourceId === sourceId)?.team ?? sourceId;

// The bots of a place that still have the earlier first name of their kind, with the new one.
export function newNames(
  sourceId: string,
  { bots, follows = [] }: Pick<Places, "bots" | "follows">,
  isHere: (sourceId: string) => boolean,
): Rename[] {
  const own = botsOf(bots, sourceId);
  // A name that only one project has would refuse the change of its team there.
  const apart = (isTeamId(sourceId) ? follows : [])
    .filter((f) => f.team === sourceId && isHere(f.sourceId))
    .flatMap((f) =>
      botsOf(bots, f.sourceId).filter(
        (b) => !f.bots.some((l) => l.id === b.id && !l.as),
      ),
    );
  const taken = [...own, ...apart].map((b) => b.name);
  return own
    .flatMap(({ id, kind, name }) => {
      const { name: old, firstName } = kindOf(kind);
      const number = numberOf(name, old);
      return number && old !== firstName
        ? [{ id, from: name, firstName, number }]
        : [];
    })
    .sort((a, b) => a.number - b.number)
    .map(({ id, from, firstName }) => {
      const to = freeName(firstName, taken);
      taken.push(to);
      return { id, from, to };
    });
}

// Only the names change, so what the owner still has to answer about a bot stays.
export const withRenames = (bots: Bot[], names: Rename[]): Bot[] =>
  bots.map((b) => {
    const to = names.find((n) => n.id === b.id)?.to;
    return to ? { ...b, name: to } : b;
  });

// Why these names cannot be saved. The same request twice has no problem.
export function renameProblem(
  { names, sourceId }: Pick<RenameRequest, "names" | "sourceId">,
  bots: Bot[],
) {
  const own = botsOf(bots, sourceId);
  const fits = ({ id, from, to }: Rename) =>
    own.some((b) => b.id === id && [from, to].includes(b.name));
  if (!names.every(fits))
    return "These names changed since you opened this. Close it, then open it again.";
  const next = withRenames(bots, names);
  const taken = next.find(
    (b) => names.some((n) => n.id === b.id) && namesake(next, b),
  );
  return taken && nameTaken(taken);
}
