import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { workspace } from "./projects.ts";
import { appId } from "./services.ts";
import { taskSource } from "./tasks.ts";
import { orchestratorId } from "./tools.ts";

// One folder of the Mac, as the owner browses it. It holds only the names of folders.
export const folderList = z.object({
  id: resourceId,
  // Its path from the home folder, such as "~/projects".
  name: text,
  // Absent in the home folder, where the list ends.
  parent: resourceId.optional(),
  folders: z.array(
    z.object({
      id: resourceId,
      name: text,
      git: z.boolean(),
      // It is the main checkout of a project in Ducky.
      added: z.boolean(),
    }),
  ),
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
  // Absent when its origin is on no code service that Ducky knows, so its code is "none".
  repository: text.optional(),
  // Where the chosen folder was, when it is not the main checkout itself.
  moved: z.enum(["inside", "worktree"]).optional(),
  // It is in Ducky now. A removed project still has its links.
  added: z.boolean(),
  tools: z.array(folderTool),
  // Those that the tools list. The main checkout has the ID of the folder.
  workspaces: z.array(workspace),
  links: z.array(
    z.object({
      name: text,
      tasks: taskSource,
      code: z.literal("none").optional(),
      agents: z.literal("none").optional(),
      workspaceId: resourceId,
      workspaceName: text,
      // Its workspace or its repository is not there any more.
      gone: z.boolean(),
      // The app whose crashes it shows.
      app: appId.optional(),
    }),
  ),
});

export type FolderCheck = z.infer<typeof folderCheck>;
