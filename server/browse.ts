import { dirname, join, relative, sep } from "node:path";
import { computerOf, isFolder } from "../shared/places.ts";
import {
  codeOf,
  type Disk,
  type Entry,
  exists,
  infoOf,
} from "./computers/disk.ts";
import { resourceId } from "../shared/schema/basics.ts";
import { type FolderList } from "../shared/schema/folders.ts";
import { Refusal } from "./refusal.ts";

// macOS can ask the owner before a program reads one of these.
const guarded = "Desktop Documents Downloads Movies Music Pictures".split(" ");

// The one of them that holds a real path.
const guardOf = (home: string, path: string) =>
  !computerOf(home) &&
  guarded.find((name) => name === relative(home, path).split(sep)[0]);

// Whether a real path is the home folder or a visible one inside it. macOS hides
// Library, although its name has no dot.
function isShown(home: string, path: string) {
  const names = relative(home, path).split(sep);
  return names[0] !== "Library" && !names.some((name) => name.startsWith("."));
}

// The real path of a folder that the page can show. Undefined never says why, so that
// nobody learns what exists elsewhere.
export async function showable(disk: Disk, home: string, path: string) {
  if (!isFolder(path)) return;
  try {
    const root = await disk.real(path);
    if (!isShown(await disk.real(home), root)) return;
    if ((await infoOf(disk, root)).kind === "folder") return root;
  } catch {
    return;
  }
}

const allowed =
  "Allow it on your Mac, in System Settings, Privacy & Security, Files and Folders, where Ducky can have the name node. Then try again.";

// A read waits while macOS asks the owner, and holds one of the four threads of Node.
// So a folder has one read for everyone, and few guarded folders can wait at once.
const reads = new Map<string, Promise<Entry[]>>();
const waiting = new Set<string>();

// What a folder holds. The refusal says what to do when macOS does not let Ducky
// read it.
export async function readFolder(disk: Disk, home: string, path: string) {
  // Only macOS asks the owner first.
  if (computerOf(path))
    return disk.list(path).catch((error) => {
      if (!["EPERM", "EACCES"].includes(codeOf(error) ?? "")) throw error;
      throw new Refusal(
        502,
        "Ducky cannot read this folder. Check its permissions on that computer.",
      );
    });
  const unanswered = new Refusal(
    502,
    "Your Mac waits for you to let Ducky read a folder. " + allowed,
  );
  let read = reads.get(path);
  if (!read) {
    if (waiting.size > 1 && guardOf(home, path)) throw unanswered;
    read = disk.list(path).finally(() => {
      reads.delete(path);
      waiting.delete(path);
    });
    reads.set(path, read);
  }
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      waiting.add(path);
      reject(unanswered);
    }, 5000);
  });
  try {
    return await Promise.race([read, late]);
  } catch (error) {
    if (["EPERM", "EACCES"].includes(codeOf(error) ?? ""))
      throw new Refusal(
        502,
        "Your Mac does not let Ducky read this folder. " + allowed,
      );
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// `home` and `root` are real paths.
async function list(
  disk: Disk,
  home: string,
  root: string,
  added: Set<string>,
): Promise<FolderList> {
  const entries = await readFolder(disk, home, root);
  const found = await Promise.all(
    entries.map(async (entry) => {
      const path = join(root, entry.name);
      // Finder shows a library of photos or music as a file.
      if (!isShown(home, path) || /\.\w+library$/i.test(path)) return;
      const id =
        entry.kind === "folder"
          ? path
          : entry.kind === "link" && (await showable(disk, home, path));
      if (!id || !resourceId.safeParse(id).success) return;
      // Looking inside a guarded folder can make macOS ask.
      const guard = guardOf(home, id);
      const git =
        (!guard || guard === guardOf(home, root)) &&
        (await exists(disk, join(id, ".git")).catch(() => false));
      return { id, name: entry.name, git, added: added.has(id) };
    }),
  );
  const folders = new Map<string, FolderList["folders"][number]>();
  // A folder that also has a link beside it is there once, with its own name.
  for (const folder of found)
    if (
      folder &&
      (!folders.has(folder.id) || folder.id === join(root, folder.name))
    )
      folders.set(folder.id, folder);
  return {
    id: root,
    name: "~" + root.slice(home.length),
    parent: root === home ? undefined : dirname(root),
    folders: [...folders.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

// The folders inside one. Without a path, it is the one that directly holds the most
// projects in Ducky, or the home folder.
export async function listFolders(
  disk: Disk,
  homePath: string,
  added: Set<string>,
  path?: string,
) {
  const home = await disk.real(homePath);
  if (path !== undefined) {
    const root = await showable(disk, home, path);
    if (root) return list(disk, home, root, added);
    throw new Refusal(
      403,
      "Ducky cannot show this folder. Choose a visible one in your home folder.",
    );
  }
  const counts = new Map<string, number>();
  for (const id of added)
    counts.set(dirname(id), (counts.get(dirname(id)) ?? 0) + 1);
  const parents = [...counts].sort(
    ([a, n], [b, m]) => m - n || a.localeCompare(b),
  );
  for (const [parent] of parents) {
    const root = await showable(disk, home, parent);
    // From the home folder, the owner can still open it and read why it failed.
    const shown = root && (await list(disk, home, root, added).catch(() => {}));
    if (shown) return shown;
  }
  return list(disk, home, home, added);
}
