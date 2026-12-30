import {
  computerId,
  computerOf,
  isFolder,
  placeOn,
} from "../../shared/places.ts";
import { resourceId } from "../../shared/schema/basics.ts";
import { listFolders } from "../browse.ts";
import {
  checkFolder,
  chooserOn,
  examine,
  noOrigin,
  type Chooser,
} from "../folders.ts";
import { ok, refuse, type Call, type Routes } from "../route.ts";
import { showCommenter } from "./comments.ts";

export const folders: Routes = ({ everyTool, projects, services }) => {
  const askedIn = ({ query }: Call) => resourceId.safeParse(query.get("path"));
  const noPath = refuse(400, "Enter the path of a folder.");
  // Undefined for this Mac.
  const computerIn = ({ query }: Call) =>
    computerId.safeParse(query.get("computer")).data ??
    computerOf(query.get("path") ?? "");
  const chooserOf = (call: Call): Chooser =>
    chooserOn(
      services,
      { device: !!call.device, added: projects.enabled() },
      computerIn(call),
    );
  // The repository of each folder that was checked. The form asks who posts there just
  // after, and must not wait for all the tools again. A device has its own entries,
  // because the Mac can check folders that a device must not know.
  const checked = new Map<string, string>();
  const keyOf = (call: Call, path: string) =>
    (call.device ? "device " : "mac ") +
    (isFolder(path) && !computerOf(path)
      ? placeOn(computerIn(call), path)
      : path);
  return [
    {
      method: "GET",
      path: "/api/folder",
      async answer(call) {
        const path = askedIn(call);
        if (!path.success) return noPath;
        const folder = await checkFolder(
          services,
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
          services,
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
      async answer(call) {
        const { added, home } = chooserOf(call);
        const computer = computerIn(call);
        const near = [...added].filter((id) => computerOf(id) === computer);
        return ok(
          await listFolders(
            services.disk,
            home,
            new Set(near),
            call.query.get("path") ?? undefined,
          ),
        );
      },
    },
  ];
};
