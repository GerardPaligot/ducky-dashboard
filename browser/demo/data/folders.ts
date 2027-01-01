import { notes, owner, repository } from "./basics.ts";

export const home = "/Users/sample";

// Holds most of the sample projects, so the list of folders starts there.
export const work = home + "/projects";

export interface SampleFolder {
  id: string;
  // The other folders are plain, or inside a repository.
  git?: boolean;
  // Absent without an origin on GitHub, so its project has no code service.
  repository?: string;
  // The main checkout, for a worktree.
  main?: string;
  // macOS does not let Ducky read it.
  closed?: boolean;
  // Ducky cannot check who posts there.
  unchecked?: boolean;
}

const clone = (name: string, repository = "example/" + name): SampleFolder => ({
  id: work + "/" + name,
  git: true,
  repository,
});

export const folders: SampleFolder[] = [
  { id: home },
  { id: home + "/Desktop" },
  { id: home + "/Documents", closed: true },
  { id: work },
  clone("android", repository),
  { id: work + "/android/app" },
  { id: work + "/archive" },
  { id: work + "/archive/empty" },
  clone("archive/weather", "example/weather"),
  { ...clone("attic"), unchecked: true },
  // The owner has these two, and the others belong to someone else.
  clone("bakery", owner + "/bakery"),
  { id: work + "/clock", git: true },
  clone("garden"),
  { id: work + "/garden/plots" },
  { id: work + "/garden-paths", git: true, main: work + "/garden" },
  clone("invoices", "client/invoices"),
  clone("journal"),
  clone("kites"),
  clone("letters"),
  clone("notes", notes),
  clone("pantry", owner + "/pantry"),
  clone("plants"),
  clone("poems", owner + "/poems"),
  clone("recipes"),
  // This one is only on this Mac, as the clock.
  { id: work + "/scratch", git: true },
  clone("sketches"),
  clone("songs"),
  // The origin of this one is on a site that Ducky does not know.
  { id: work + "/telescope", git: true },
  clone("tools"),
];
