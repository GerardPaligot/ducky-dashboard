// What the release script and the server share in ~/.ducky.
import { createHash } from "node:crypto";
import {
  existsSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  progress,
  repositoryName,
  type Progress,
} from "../../shared/schema/updates.ts";

export const updateLabel = "local.ducky.update";

// "current" is the live release. "previous" is the one a rollback returns to.
export function linked(folder: string, name: "current" | "previous") {
  try {
    return basename(readlinkSync(join(folder, name)));
  } catch {
    return;
  }
}

export function writeProgress(
  folder: string,
  commit: string,
  step: Progress["step"],
  more?: Pick<Progress, "message" | "during" | "wentBack">,
) {
  const file = join(folder, "update.json");
  const value: Progress = {
    commit,
    step,
    at: new Date().toISOString(),
    ...more,
  };
  writeFileSync(file + ".new", JSON.stringify(value), { mode: 0o600 });
  renameSync(file + ".new", file);
}

export function readProgress(folder: string) {
  try {
    return progress.parse(
      JSON.parse(readFileSync(join(folder, "update.json"), "utf8")),
    );
  } catch {
    return;
  }
}

// SQLite holds the lock, so macOS frees it when its owner stops for any reason.
// Keep the result: the lock lasts until it is closed.
function lock(folder: string, name: string, timeout: number) {
  const db = new DatabaseSync(join(folder, name), { timeout });
  try {
    db.exec("BEGIN IMMEDIATE");
    return db;
  } catch (error) {
    db.close();
    const busy = 5;
    if ((error as { errcode?: number }).errcode !== busy) throw error;
  }
}

// For what changes the live version.
export const lockReleases = (folder: string, timeout = 0) =>
  lock(folder, "release.lock", timeout);

// For what makes the files of a version. It changes nothing for the live one.
export const lockBuild = (folder: string, timeout = 0) =>
  lock(folder, "prepare.lock", timeout);

// `releases` has the versions that were live. `ready` has the next one, which was not.
export const isReady = (folder: string, commit: string) =>
  ["releases", "ready"].some((place) =>
    existsSync(join(folder, place, commit)),
  );

const failedRecord = (folder: string) => join(folder, "prepare-failed");

export const recordFailedPreparation = (folder: string, commit: string) =>
  writeFileSync(failedRecord(folder), commit, { mode: 0o600 });

// Ducky prepares a commit again only when the owner asks for the update.
export const preparationFailed = (folder: string, commit: string) =>
  existsSync(failedRecord(folder)) &&
  readFileSync(failedRecord(folder), "utf8") === commit;

export function releaseDate(folder: string, commit: string) {
  const file = join(folder, "releases", commit, "release.json");
  // Releases made before this file existed have no date.
  if (!existsSync(file)) return;
  return z
    .object({ date: z.string().optional() })
    .parse(JSON.parse(readFileSync(file, "utf8"))).date;
}

const readObject = (file: string): Record<string, unknown> =>
  existsSync(file)
    ? z.looseObject({}).parse(JSON.parse(readFileSync(file, "utf8")))
    : {};

// The version of the code that runs now.
export const packageVersion = () =>
  z
    .object({ version: z.string() })
    .parse(readObject(join(import.meta.dirname, "../../package.json"))).version;

// Where a version comes from. One from before this was recorded says it in its
// package.json, with the name of the service in front. Undefined when nothing says it,
// such as for a commit of this Mac, and then nobody can call it another repository.
export function releaseRepository(folder: string, commit: string) {
  const at = (name: string) =>
    readObject(join(folder, "releases", commit, name)).repository;
  const own = at("release.json") ?? at("package.json");
  return typeof own === "string"
    ? repositoryName.safeParse(own.replace(/^\w+:/, "")).data
    : undefined;
}

// The ID that Git gives to a file or a folder, to compare it with the code service's.
export function gitId(path: string): string {
  const folder = statSync(path).isDirectory();
  const content = folder
    ? Buffer.concat(
        readdirSync(path)
          .map((name) => {
            const stat = statSync(join(path, name));
            const tree = stat.isDirectory();
            const mode = tree
              ? "40000"
              : stat.mode & 0o100
                ? "100755"
                : "100644";
            return { name, mode, order: tree ? name + "/" : name };
          })
          .sort((a, b) =>
            Buffer.compare(Buffer.from(a.order), Buffer.from(b.order)),
          )
          .map(({ name, mode }) =>
            Buffer.concat([
              Buffer.from(`${mode} ${name}\0`),
              Buffer.from(gitId(join(path, name)), "hex"),
            ]),
          ),
      )
    : readFileSync(path);
  return createHash("sha1")
    .update(`${folder ? "tree" : "blob"} ${content.length}\0`)
    .update(content)
    .digest("hex");
}

// The ID of the script that set up the macOS services, as Git gives it.
function releaseServices(folder: string, commit?: string) {
  if (!commit) return;
  const file = join(folder, "releases", commit, "deploy/mac-services.mjs");
  return existsSync(file) ? gitId(file) : undefined;
}

const record = (folder: string) => join(folder, "services");

export const recordServices = (folder: string, script: string) =>
  writeFileSync(record(folder), gitId(script), { mode: 0o600 });

// A setup made before this record existed was the one of the live release.
export const installedServices = (folder: string) =>
  existsSync(record(folder))
    ? readFileSync(record(folder), "utf8")
    : releaseServices(folder, linked(folder, "current"));

// A rollback changes the release, not the services.
export function otherServices(folder: string, commit: string) {
  const own = releaseServices(folder, commit);
  return !!own && own !== installedServices(folder);
}

// A repository that the Ducky folder may not have as its origin.
type Other = { repository: string; url: string };

// An update never changes the Ducky folder, whose scripts and templates the setup uses.
const refreshFolder = (other?: Other) =>
  other
    ? `git fetch ${other.url} main && git switch --detach FETCH_HEAD && npm ci`
    : "git switch main && git pull && npm ci";

export const gatewayCommands = (other?: Other) => [
  refreshFolder(other),
  "npm run remote:setup -- gateway",
];

// The setup keeps the address and the server of today.
export const servicesCommands = (other?: Other) => [
  refreshFolder(other),
  "npm run setup",
  other ? `npm run release -- latest ${other.repository}` : "npm run release",
];
