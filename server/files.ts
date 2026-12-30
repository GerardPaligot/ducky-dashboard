import { readFile } from "node:fs/promises";
import { extname } from "node:path";

const contentTypes = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css"],
  [".js", "text/javascript"],
  [".woff2", "font/woff2"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  // The demo has one.
  [".mp4", "video/mp4"],
  [".webmanifest", "application/manifest+json"],
]);

// A file of the built page.
export async function readPage(address: string) {
  const path = address === "/" ? "/index.html" : address;
  const type = contentTypes.get(extname(path));
  if (!type || !/^\/(?:assets\/)?[a-zA-Z0-9._-]+$/.test(path)) return;
  const content = await readFile(
    new URL("../dist" + path, import.meta.url),
  ).catch(() => undefined);
  // The build puts a digest of the content in the name of these files.
  return content && { type, content, lasts: path.startsWith("/assets/") };
}
