import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { workspace } from "./projects.ts";
import { taskSource } from "./tasks.ts";
import { orchestratorId } from "./tools.ts";

// Git folders that Ducky found beside the known projects.
export const folderList = z.object({
  folders: z.array(z.object({ id: resourceId, name: text })),
});

export type FolderList = z.infer<typeof folderList>;

export const folderTool = z.object({
  id: orchestratorId,
  // The tool already has the folder, so Ducky never adds it there again.
  known: z.boolean(),
  // Why Ducky can add nothing there now: neither the folder nor a workspace.
  problem: text.optional(),
});

export type FolderTool = z.infer<typeof folderTool>;

// What the form shows about a folder before it changes anything.
export const folderCheck = z.object({
  // The real path of the main checkout.
  id: resourceId,
  name: text,
  repository: text,
  enabled: z.boolean(),
  tools: z.array(folderTool),
  // Those that the tools list. The main checkout has the ID of the folder.
  workspaces: z.array(workspace),
  links: z.array(
    z.object({
      name: text,
      tasks: taskSource,
      workspaceId: resourceId,
      workspaceName: text,
      // Its workspace or its repository is not there any more.
      gone: z.boolean(),
    }),
  ),
});

export type FolderCheck = z.infer<typeof folderCheck>;
