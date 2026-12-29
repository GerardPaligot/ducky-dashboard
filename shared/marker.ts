// The mark of a launch in what its agent writes on the code service. The code service
// does not show it. All the reviewers write with the account of the owner, so nothing
// else says which one it was. Public repositories show it in the source of a comment, so
// it holds only the ID, and the number, the kind and the part of a finding.
import { findingKind, type FindingKind } from "./schema/finding-kinds.ts";
import { allParts, part, type Part } from "./schema/parts.ts";

// It comes before the 🤖, because a robot comment is known by its end.
export const markerOf = (requestId: string) => `<!-- ducky:${requestId} -->`;

// The mark of one finding. A comment from before the kinds has the one above.
export const findingMark = (
  requestId: string,
  number: number,
  kind: FindingKind,
) => `<!-- ducky:${requestId} ${number} ${kind} -->`;

// It comes directly after the mark of a finding, which an older release still reads.
export const partMark = (part: Part) => `<!-- part:${part} -->`;

const marker = RegExp(
  `<!-- ducky:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?: ([1-9]\\d?) (${findingKind.options.join("|")}) -->(?: ?<!-- part:(${allParts.join("|")}) -->)?| -->)`,
  "gi",
);

export type Mark = {
  launch: string;
  number?: number;
  kind?: FindingKind;
  part?: Part;
};

// Both marks, in the order of the text.
export const marksIn = (body: string): Mark[] =>
  [...body.matchAll(marker)].map(([, id, number, kind, named]) => ({
    launch: id.toLowerCase(),
    ...(kind && {
      number: Number(number),
      kind: findingKind.parse(kind.toLowerCase()),
    }),
    ...(named && { part: part.parse(named.toLowerCase()) }),
  }));

// The launches that a text names, once for each time.
export const launchesIn = (body: string) =>
  marksIn(body).map(({ launch }) => launch);
