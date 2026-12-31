import { type Snapshot } from "../schema/snapshot.ts";

// The first click that a work shows.
export const clickOn = (keys: string[], { clicks }: Pick<Snapshot, "clicks">) =>
  clicks?.find(({ on }) => on.some((key) => keys.includes(key)));
