import { z } from "zod";
import { resourceId } from "./basics.ts";

// Says what the owner wants, so that two devices or a second try end the same.
export const starRequest = z.strictObject({
  projectId: resourceId,
  starred: z.boolean(),
});

export type StarRequest = z.infer<typeof starRequest>;
