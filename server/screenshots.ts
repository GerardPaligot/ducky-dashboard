import { createHash, randomUUID } from "node:crypto";
import { basename, join } from "node:path";
import { lastCheck } from "../shared/final.ts";
import { endOf } from "../shared/launches.ts";
import { pullAt, repositoryOf } from "../shared/links.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type LinkedProject } from "../shared/schema/projects.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { type PR } from "../shared/schema/pulls.ts";
import {
  type Screenshot,
  type ScreenshotPair,
  type Screenshots,
  type Video,
} from "../shared/schema/screenshots.ts";
import {
  imageLimit,
  imagesKey,
  mostKeptPairs,
  mostPairs,
  screenshotDays,
  screenshotFolder,
  screenshotPath,
  titleOf,
  videoLimit,
} from "../shared/screenshots.ts";
import { testsProduct } from "../shared/testing.ts";
import { type Disk, failure, infoOf, isMissing } from "./computers/disk.ts";
import { imageIn } from "./images.ts";
import { unsureTools } from "./messages.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { readReal, type Wrong } from "./real-files.ts";
import { type Services } from "./services.ts";
import { type Kept, type Stored } from "./storage/screenshots.ts";
import { type Stores } from "./storage/index.ts";
import { videoIn } from "./videos.ts";
import { alone } from "./worktrees.ts";

const kept = screenshotDays * 86_400_000;

// Between two looks at the pull requests whose images are old.
const cleansEvery = 3_600_000;

const sides = ["before", "after"] as const;

type Side = (typeof sides)[number];

const named =
  /^(?<order>\d{1,2})-(?<title>.+)-(?<size>wide|phone)-(?<side>before|after)\.(?:png|jpe?g)$/iu;

const filmed = /^\d{1,2}-(?<title>.+)\.(?:mp4|webm)$/iu;

type Files = {
  order: number;
  title: string;
  size: ScreenshotPair["size"];
} & Partial<Record<Side, string>>;

// The names of the files say what each one is. The order of the numbers is the one of the
// agent, the most important first. Both images of a pair should have the same number. If
// each has its own, the title and the size say which ones are together.
export function pairsOf(names: string[]) {
  const pairs = new Map<string, Files>();
  const others: string[] = [];
  for (const name of names.toSorted()) {
    const found = named.exec(name)?.groups;
    if (!found) {
      others.push(name);
      continue;
    }
    const size = found.size.toLowerCase() as Files["size"];
    const side = found.side.toLowerCase() as Side;
    const title = titleOf(found.title);
    const order = Number(found.order);
    const key = JSON.stringify([order, title, size]);
    const pair = pairs.get(key) ?? { order, title, size };
    pair[side] ??= name;
    pairs.set(key, pair);
  }
  // The names are in their order already, and a sort keeps it for the same number.
  const sorted = [...pairs.values()].sort((a, b) => a.order - b.order);
  const joined: Files[] = [];
  for (const pair of sorted) {
    const half = joined.find(
      (p) =>
        p.title === pair.title &&
        p.size === pair.size &&
        sides.every((side) => !p[side] !== !pair[side]),
    );
    if (half) Object.assign(half, { ...pair, order: half.order });
    else joined.push(pair);
  }
  return { pairs: joined, others };
}

const megabytes = (limit: number) => `is larger than ${limit / 1024 / 1024} MB`;

const wrongs: Record<Exclude<Wrong, "large">, string> = {
  "folder-link": "is in a folder that is a link",
  link: "is a link, and Ducky opens only a real file",
  missing: "is gone",
  "not-file": "is not a file",
  unreadable: "could not be read",
};

const wrongOf = (wrong: Wrong, limit: number) =>
  wrong === "large" ? megabytes(limit) : wrongs[wrong];

const plural = (count: number, one: string, more: string) =>
  `${count} ${count === 1 ? one : more}`;

// What a launch left in the folder. Undefined without a file of its own. A worktree that is
// used again can still have those of an earlier launch.
async function look(disk: Disk, worktree: string, since: number) {
  const folder = join(worktree, screenshotFolder);
  try {
    const place = await infoOf(disk, folder);
    if (place.kind === "link")
      return place.mtimeMs < since
        ? undefined
        : { version: "link", names: [], link: true };
    const inside = (await disk.list(folder))
      .map(({ name }) => name)
      .filter((name) => !name.startsWith("."));
    const infos = await disk.infos(inside.map((name) => join(folder, name)));
    const files = infos.map((info, i) => {
      if ("code" in info) throw failure(info.code);
      return { name: inside[i], mtimeMs: info.mtimeMs, size: info.size };
    });
    const own = files.filter(({ mtimeMs }) => mtimeMs >= since);
    if (!own.length) return;
    return {
      names: own.map(({ name }) => name),
      version: createHash("sha256")
        .update(
          JSON.stringify(own.map((f) => [f.name, f.mtimeMs, f.size]).sort()),
        )
        .digest("hex"),
    };
  } catch (error) {
    if (isMissing(error)) return;
    throw error;
  }
}

async function readPairs(disk: Disk, worktree: string, names: string[]) {
  const { pairs, others } = pairsOf(names);
  const images = new Map<string, Kept>();
  const read = async (name: string) => {
    const file = await readReal(
      disk,
      worktree,
      screenshotFolder,
      join(screenshotFolder, basename(name)),
      imageLimit,
    );
    if ("wrong" in file) return wrongOf(file.wrong, imageLimit);
    const image = imageIn(file.bytes);
    if (!image) return "is not a whole PNG or JPEG image of a usual size";
    const { type, width, height } = image;
    const id = randomUUID();
    images.set(id, { type, content: file.bytes });
    return { src: screenshotPath + id, width, height } satisfies Screenshot;
  };
  const shown: ScreenshotPair[] = [];
  for (const { title, size, ...files } of pairs.slice(0, mostPairs)) {
    const pair: ScreenshotPair = { title, size };
    const missing: string[] = [];
    for (const side of sides) {
      const name = files[side];
      const found = name ? await read(name) : "was not taken";
      if (typeof found === "string")
        missing.push(`The image ${side} the change ${found}.`);
      else pair[side] = found;
    }
    if (missing.length) pair.missing = missing.join(" ");
    shown.push(pair);
  }
  const note = [
    pairs.length > mostPairs &&
      `The test has ${pairs.length} pairs. Ducky keeps the first ${mostPairs}.`,
    others.length &&
      `Ducky left out ${plural(others.length, "file", "files")} with another name or format.`,
  ]
    .filter(Boolean)
    .join(" ");
  return { pairs: shown, note: note || undefined, images };
}

// The first video of a test, and why Ducky left it or another one out.
async function readVideo(
  disk: Disk,
  worktree: string,
  names: string[],
  of: Pick<Video, "commit" | "from">,
): Promise<{ video?: Video; kept?: Kept; wrong?: string; note?: string }> {
  const [name] = names.toSorted(
    (a, b) => parseInt(a) - parseInt(b) || a.localeCompare(b),
  );
  if (!name) return {};
  const more =
    names.length > 1
      ? `The test has ${names.length} videos. Ducky keeps the first one.`
      : undefined;
  const file = await readReal(
    ...([disk, worktree, screenshotFolder] as const),
    join(screenshotFolder, basename(name)),
    videoLimit,
  );
  const found =
    "wrong" in file ? wrongOf(file.wrong, videoLimit) : videoIn(file.bytes);
  if (typeof found === "string" || "wrong" in file) {
    const wrong = `The video ${found}.`;
    return { wrong, note: [wrong, more].filter(Boolean).join(" ") };
  }
  return {
    video: {
      ...{ ...found, ...of, src: screenshotPath + randomUUID() },
      title: titleOf(filmed.exec(name)!.groups!.title),
    },
    kept: { type: found.type, content: file.bytes },
    note: more,
  };
}

const hasImage = (pair: ScreenshotPair) => !!(pair.before || pair.after);

const ofRun = (url: string) =>
  url.startsWith("run:") ? url.slice("run:".length) : undefined;

// Copies the images that the agents of the tests leave in their worktrees, so that they
// stay when a worktree goes.
export function createScreenshots(
  { disk, readOutcomes }: Pick<Services, "disk" | "readOutcomes">,
  {
    projects,
    screenshots,
    workflows,
  }: Pick<Stores, "projects" | "screenshots" | "workflows">,
) {
  let cleaned = 0;

  // Whether a final check asked for this launch. It only adds what was missing.
  const isAsked = ({ requestId, workflow }: Assignment) =>
    !!workflow &&
    !!workflows
      .run(workflow)
      ?.checks?.some((c) =>
        c.events.some((e) => e.kind === "sent" && e.requestId === requestId),
      );

  // Whether the launch left something new, or what is stored already.
  async function take(url: string, launch: Assignment, known?: Stored) {
    const { createdAt, requestId, revision, workspaceId } = launch;
    const found = await look(disk, workspaceId!, Date.parse(createdAt));
    // Its worktree can be gone, and the copies stay.
    if (!found) return false;
    const { version } = found;
    if (known?.requestId === requestId && known.version === version)
      return true;
    const of = { from: requestId, commit: revision! };
    const isVideo = (name: string) => filmed.test(name);
    const isLink = "link" in found;
    const { images, ...rest } = isLink
      ? {
          images: new Map<string, Kept>(),
          pairs: [],
          note: `The folder ${screenshotFolder} is a link, and Ducky opens only a real one.`,
        }
      : await readPairs(
          disk,
          workspaceId!,
          found.names.filter((name) => !isVideo(name)),
        );
    const film = isLink
      ? {}
      : await readVideo(disk, workspaceId!, found.names.filter(isVideo), of);
    const note = [rest.note, film.note].filter(Boolean).join(" ") || undefined;
    const before = known?.record;
    const noVideo = film.wrong
      ? { from: requestId, why: film.wrong }
      : film.video
        ? undefined
        : before?.noVideo;
    if (
      !images.size &&
      !film.video &&
      (before?.video || before?.pairs.some(hasImage))
    ) {
      const why = `A later test left no image that Ducky can show. ${note ?? ""}`;
      const record = { ...before, noVideo, note: why.trim() };
      screenshots.update({ requestId, version, record });
      return true;
    }
    // What stays says which test took it.
    const earlier = (before?.pairs.some(hasImage) ? before.pairs : []).map(
      (pair) => ({
        ...{ from: known!.requestId, commit: before!.commit },
        ...pair,
      }),
    );
    const pairs = rest.pairs.map((pair) => ({ ...pair, ...of }));
    const isNew = (pair: ScreenshotPair) =>
      pairs.some((p) => p.title === pair.title && p.size === pair.size);
    const record: Screenshots = {
      ...{ url, outdated: false, note },
      // With only a new video, the images are still about their commit.
      commit: images.size || !earlier.length ? revision! : before!.commit,
      takenAt: new Date().toISOString(),
      pairs: images.size
        ? [
            ...pairs,
            ...(isAsked(launch) ? earlier.filter((p) => !isNew(p)) : []),
          ].slice(0, mostKeptPairs)
        : earlier.length
          ? earlier
          : pairs,
      video: film.video ?? before?.video,
      noVideo,
    };
    if (film.video && film.kept)
      images.set(film.video.src.split("/").at(-1)!, film.kept);
    screenshots.save({ requestId, version, record }, images);
    return true;
  }

  // Where the images of a test go. Undefined for a test of no known work.
  function keyFor(
    { prNumber, projectId, workflow }: Assignment,
    linked: LinkedProject[],
    runs: Map<string, Run>,
  ) {
    const project = linked.find((p) => p.id === projectId);
    if (prNumber) return project && pullAt(project.repository, prNumber);
    const run = workflow ? runs.get(workflow) : undefined;
    return run?.next.local ? imagesKey(run) : undefined;
  }

  // The images from before a pull request go with it once it is open.
  function moveAll() {
    for (const { record } of screenshots.all()) {
      const id = ofRun(record.url);
      const pull = id && workflows.run(id)?.pull;
      if (pull) screenshots.move(record.url, pull.url);
    }
  }

  // The latest test that left images counts, once its agent ended.
  const collect = (catalog: Catalog) =>
    alone("screenshots", async () => {
      const work = {
        agents: catalog.agents,
        assignments: projects.allAssignments(),
        projects: projects.list(),
        errors: unsureTools(catalog),
      };
      const tests = work.assignments.filter((a) => testsProduct(a.profile));
      const recent = tests.filter(
        (a) =>
          a.revision &&
          a.workspaceId &&
          a.status === "started" &&
          // Older images are deleted, and must not come back.
          Date.now() - Date.parse(a.createdAt) < kept,
      );
      moveAll();
      // One read for all of them, and only for a review in Ducky.
      const runs = new Map(
        recent.some((a) => a.workflow && !a.prNumber)
          ? workflows.runs().map((run) => [run.id, run])
          : [],
      );
      const groups = Map.groupBy(
        recent
          .flatMap((launch) => {
            const url = keyFor(launch, work.projects, runs);
            return url ? [{ launch, url }] : [];
          })
          // The latest first.
          .sort(
            (a, b) =>
              Date.parse(b.launch.createdAt) - Date.parse(a.launch.createdAt),
          ),
        ({ url }) => url.toLowerCase(),
      );
      // The folder then belongs to that later test, also while it works.
      const isReused = (launch: Assignment) =>
        tests.some(
          (a) =>
            a.workspaceId === launch.workspaceId &&
            Date.parse(a.createdAt) > Date.parse(launch.createdAt),
        );
      for (const [key, group] of groups) {
        const known = screenshots.of(key);
        for (const { launch, url } of group) {
          if (endOf(launch, work) !== undefined && !isReused(launch)) {
            // One folder that cannot be read must not hold back the other work.
            const taken = await take(url, launch, known).catch(() => {
              process.stderr.write(
                "Ducky could not copy the images of a test.\n",
              );
              return true;
            });
            if (taken) break;
          }
          // An earlier test never takes the place of what is stored.
          if (launch.requestId === known?.requestId) break;
        }
      }
    });

  const runAt = (url: string): Run | undefined => {
    const id = ofRun(url);
    return id ? workflows.run(id) : undefined;
  };

  // The repository that a group is about. Undefined for a workflow without its project.
  const homeOf = (url: string) => {
    if (!ofRun(url)) return repositoryOf(url);
    const run = runAt(url);
    return projects
      .list()
      .find((p) => p.id === run?.projectId)
      ?.repository.toLowerCase();
  };

  const hasProject = (url: string) => {
    const home = homeOf(url);
    return (
      !!home && projects.list().some((p) => p.repository.toLowerCase() === home)
    );
  };

  // The last commit of the work that Ducky knows.
  const headOf = (url: string, prs: Pick<PR, "url" | "headRefOid">[]) => {
    const run = runAt(url);
    return run
      ? (lastCheck(run)?.head ?? run.local?.end?.commit ?? run.local?.commit)
      : prs.find((p) => p.url.toLowerCase() === url.toLowerCase())?.headRefOid;
  };

  return {
    collect,
    // Those of the projects on the page. `prs` are the open pull requests that the code
    // service listed.
    async shown(
      catalog: Catalog,
      prs: Pick<PR, "url" | "headRefOid">[],
      visible: Pick<LinkedProject, "repository">[],
    ): Promise<Screenshots[]> {
      await collect(catalog);
      const here = new Set(visible.map((p) => p.repository.toLowerCase()));
      return screenshots.all().flatMap((group) => {
        const { record } = group;
        if (!here.has(homeOf(record.url) ?? "")) return [];
        const head = headOf(record.url, prs);
        // Once it ended, the last answer stays.
        const outdated = head ? head !== record.commit : record.outdated;
        if (outdated !== record.outdated)
          screenshots.update({ ...group, record: { ...record, outdated } });
        return [{ ...record, outdated }];
      });
    },
    // An image or the video of a project that is in Ducky.
    image(id: string): Kept | undefined {
      const found = screenshots.image(id);
      return found && hasProject(found.url) ? found : undefined;
    },
    // Deletes what is no longer needed. Only a sure answer of the code service counts.
    async clean(now = Date.now()) {
      if (now - cleaned < cleansEvery) return;
      cleaned = now;
      // One that ended long ago has old images too, so the others need no question.
      const old = screenshots
        .all()
        .filter(({ record }) => now - Date.parse(record.takenAt) >= kept);
      await Promise.all(
        old.map(async ({ record: { url } }) => {
          // The project left Ducky or its repository has another name. Nothing shows them.
          if (!hasProject(url)) return screenshots.remove(url);
          if (ofRun(url)) {
            if (runAt(url)!.dismissed) screenshots.remove(url);
            return;
          }
          const number = Number(url.split("/").at(-1));
          const [pull] = await readOutcomes(
            repositoryOf(url)!,
            [number],
            "fresh",
          ).get(number)!;
          if (!pull?.closedAt || pull.state === "OPEN") return;
          if (now - Date.parse(pull.closedAt) >= kept) screenshots.remove(url);
        }),
      );
    },
  };
}
