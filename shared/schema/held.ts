import { z } from "zod";
import { text } from "./basics.ts";
import { pr } from "./pulls.ts";
import { task } from "./tasks.ts";

// What the page of a linked project has, so that the overview can say what needs the owner
// there.
export const held = z.object({
  projectId: text,
  // The IDs of its agents.
  agents: z.array(text),
  // The URLs of its pull requests, in the order of its page.
  prs: z.array(text),
  // Only those that something else is about. `linkedOnly` when its list lacks it.
  tasks: z.array(
    z.object({ id: text, linkedOnly: z.literal(true).optional() }),
  ),
  // Those that the lists of the overview lack, because they are of somebody else.
  others: z.object({ prs: z.array(pr), tasks: z.array(task) }),
  // A list or some robot comments of it were not read, so something can be missing.
  unread: z.literal(true).optional(),
});

export type Held = z.infer<typeof held>;
