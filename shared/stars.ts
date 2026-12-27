import { type StarRequest } from "./schema/stars.ts";

export const withStar = (
  list: string[] = [],
  { projectId, starred }: StarRequest,
) => [
  ...list.filter((id) => id !== projectId),
  ...(starred ? [projectId] : []),
];
