import { z } from "zod";
import {
  computerOf,
  hasSteps,
  isFolder,
  pathOf,
  placeOn,
} from "../../shared/places.ts";
import { ComputerAway } from "./away.ts";
import { type Disk, failure, type Info, msOf } from "./disk.ts";
import { type Ask } from "./link.ts";

const kind = z.enum(["file", "folder", "link", "other"]);

const info = z.object({
  kind,
  size: z.number(),
  mode: z.number(),
  mtime: z.string().transform(BigInt),
  ctime: z.string().transform(BigInt),
});

const infoOrCode = z.union([z.object({ code: z.string() }), info]);

// A large file comes in several answers, so that others can come between them.
const part = 4 * 1024 * 1024;

const packed = (text: string) => Buffer.from(text).toString("base64");

// The files of one other computer, with paths without its name.
export function diskOver(ask: Ask): Disk {
  const act = async (op: string, args: Record<string, unknown>) =>
    void (await ask(op, args));
  const readPart = async (path: string, start: number, limit: number) => {
    const { bytes, mtime, size } = info
      .extend({ bytes: z.string() })
      .parse(await ask("read", { path, start, limit }));
    return { bytes: Buffer.from(bytes, "base64"), mtime, size };
  };
  return {
    async infos(paths, { follow } = {}) {
      const rows = z
        .array(infoOrCode)
        .parse(paths.length ? await ask("info", { paths, follow }) : []);
      return rows.map((row) =>
        "code" in row ? row : { ...row, mtimeMs: msOf(row.mtime) },
      );
    },
    async read(path, { start = 0, limit = Infinity } = {}) {
      const first = await readPart(path, start, Math.min(part, limit));
      const { mtime, size } = first;
      const parts = [first.bytes];
      let count = first.bytes.length;
      while (count < limit && start + count < size) {
        const next = await readPart(
          path,
          start + count,
          Math.min(part, limit - count),
        );
        // Two halves of different versions are no file.
        if (next.mtime !== mtime || next.size !== size || !next.bytes.length)
          throw failure("EAGAIN");
        parts.push(next.bytes);
        count += next.bytes.length;
      }
      return { bytes: Buffer.concat(parts), size, mtimeMs: msOf(mtime) };
    },
    rows: async (path, sql, values = []) =>
      z
        .array(
          z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
        )
        .parse(await ask("rows", { path, sql, values })),
    // No real folder has such a name, and it would lead out of this one.
    list: async (path, { recursive } = {}) =>
      z
        .array(z.object({ name: z.string().refine((n) => !hasSteps(n)), kind }))
        .parse(await ask("list", { path, recursive })),
    real: async (path) => z.string().parse(await ask("real", { path })),
    write: (path, content, mode) =>
      act("write", { path, bytes: packed(content), mode }),
    append: (path, content) => act("append", { path, bytes: packed(content) }),
    makeFolder: (path, mode) => act("makeFolder", { path, mode }),
    makeTemp: async (_near, start) =>
      z.string().parse(await ask("makeTemp", { start })),
    copy: (from, to, { wholeSecond } = {}) =>
      act("copy", { from, to, wholeSecond }),
    remove: (path) => act("remove", { path }),
  };
}

// One disk for every place. The name of the computer in front of a path chooses it.
export function diskOf(
  here: Disk,
  // Undefined for one that is off or not known, which is no answer either.
  diskAt: (computer: string) => Disk | undefined,
): Disk {
  const at = (place: string) => {
    const computer = computerOf(place);
    // What another computer says can lead out of its own paths.
    if (!isFolder(place)) throw failure("EINVAL");
    if (!computer) return { disk: here, path: place, computer };
    const disk = diskAt(computer);
    if (!disk) throw new ComputerAway(computer);
    return { disk, path: pathOf(place), computer };
  };
  return {
    async infos(places, how) {
      const found = new Array<Info | { code: string }>(places.length);
      places.forEach(at);
      const groups = Map.groupBy(places.keys(), (i) => computerOf(places[i]));
      await Promise.all(
        [...groups.values()].map(async (group) => {
          const { disk } = at(places[group[0]]);
          const paths = group.map((i) => pathOf(places[i]));
          const infos = await disk.infos(paths, how);
          group.forEach((i, j) => (found[i] = infos[j]));
        }),
      );
      return found;
    },
    async read(place, how) {
      const { disk, path } = at(place);
      return disk.read(path, how);
    },
    async rows(place, sql, values) {
      const { disk, path } = at(place);
      return disk.rows(path, sql, values);
    },
    async list(place, how) {
      const { disk, path } = at(place);
      return disk.list(path, how);
    },
    async real(place) {
      const { computer, disk, path } = at(place);
      return placeOn(computer, await disk.real(path));
    },
    async write(place, content, mode) {
      const { disk, path } = at(place);
      return disk.write(path, content, mode);
    },
    async append(place, content) {
      const { disk, path } = at(place);
      return disk.append(path, content);
    },
    async makeFolder(place, mode) {
      const { disk, path } = at(place);
      return disk.makeFolder(path, mode);
    },
    async makeTemp(near, start) {
      const { computer, disk, path } = at(near);
      return placeOn(computer, await disk.makeTemp(path, start));
    },
    async copy(from, to, how) {
      const [one, two] = [at(from), at(to)];
      if (one.computer !== two.computer) throw failure("EXDEV");
      return one.disk.copy(one.path, two.path, how);
    },
    async remove(place) {
      const { disk, path } = at(place);
      return disk.remove(path);
    },
  };
}
