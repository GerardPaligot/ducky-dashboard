// What Ducky finds in a folder, as the form of the page reads it.
import { type ComputerId, computerOf } from "../../shared/places.ts";
import { type Context } from "../context.ts";
import { checkFolder, chooserOn } from "../folders.ts";

export async function folderAt(
  { everyTool, projects, services }: Context,
  path: string,
  computer: ComputerId | undefined = computerOf(path),
) {
  return checkFolder(
    services,
    await everyTool(),
    services.orchestrators,
    projects,
    path,
    chooserOn(services, { device: false, added: projects.enabled() }, computer),
  );
}
