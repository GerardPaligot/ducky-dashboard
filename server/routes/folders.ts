import { resourceId } from "../../shared/schema/basics.ts";
import { listFolders } from "../browse.ts";
import { checkFolder, examine, noOrigin, type Chooser } from "../folders.ts";
import { ok, refuse, type Call, type Routes } from "../route.ts";
import { showCommenter } from "./comments.ts";

export const folders: Routes = ({ everyTool, projects, services }) => {
  const askedIn = ({ query }: Call) => resourceId.safeParse(query.get("path"));
  const noPath = refuse(400, "Enter the path of a folder.");
  const chooserOf = ({ device }: Call): Chooser => ({
    home: services.home,
    device: !!device,
    added: projects.enabled(),
  });
  // The repository of each folder that was checked. The form asks who posts there just
  // after, and must not wait for all the tools again. A device has its own entries,
  // because the Mac can check folders that a device must not know.
  const checked = new Map<string, string>();
  const keyOf = ({ device }: Call, path: string) =>
    (device ? "device " : "mac ") + path;
  return [
    {
      method: "GET",
      path: "/api/folder",
      async answer(call) {
        const path = askedIn(call);
        if (!path.success) return noPath;
        const folder = await checkFolder(
          services.git,
          await everyTool(),
          services.orchestrators,
          projects,
          path.data,
          chooserOf(call),
        );
        if (folder.repository)
          checked.set(keyOf(call, folder.id), folder.repository);
        return ok(folder);
      },
    },
    {
      // The same answer as for a linked project, before the folder is in Ducky.
      method: "GET",
      path: "/api/folder/commenter",
      async answer(call) {
        const path = askedIn(call);
        if (!path.success) return noPath;
        const known = checked.get(keyOf(call, path.data));
        if (known) return showCommenter(services, known);
        const { repository } = await examine(
          services.git,
          await everyTool(),
          path.data,
          chooserOf(call),
        );
        return repository
          ? showCommenter(services, repository)
          : refuse(409, noOrigin());
      },
    },
    {
      method: "GET",
      path: "/api/folders",
      // A paired device gets the same answer as the Mac.
      answer: async ({ query }) =>
        ok(
          await listFolders(
            services.home,
            projects.enabled(),
            query.get("path") ?? undefined,
          ),
        ),
    },
  ];
};
