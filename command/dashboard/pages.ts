// The files of the built page, and what protects every answer of the dashboard in a browser.
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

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

export const pageHeaders = new Map([
  [
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
  ],
  ["Cross-Origin-Resource-Policy", "same-origin"],
  ["X-Content-Type-Options", "nosniff"],
  ["Referrer-Policy", "no-referrer"],
  ["Cache-Control", "no-store"],
]);

// The packed dashboard is in the folder of the page.
const packed = fileURLToPath(new URL("..", import.meta.url));
export const builtPage = existsSync(join(packed, "index.html"))
  ? packed
  : fileURLToPath(new URL("../../dist", import.meta.url));

// A file of the built page.
export async function readPage(folder: string, address: string) {
  const path = address === "/" ? "/index.html" : address;
  const type = contentTypes.get(extname(path));
  if (!type || !/^\/(?:assets\/)?[a-zA-Z0-9._-]+$/.test(path)) return;
  const content = await readFile(join(folder, path)).catch(() => undefined);
  // The build puts a digest of the content in the name of these files.
  return content && { type, content, lasts: path.startsWith("/assets/") };
}

// The script that the page of now runs. Its name has a digest of its content. Each call of the
// page asks it, so the page is read again only when its file changed.
export function entryIn(folder: string) {
  let known: { version: string; entry?: string } | undefined;
  return async () => {
    const found = await stat(join(folder, "index.html")).catch(() => undefined);
    if (!found) return;
    const version = [found.ino, found.size, found.mtimeMs].join();
    if (known?.version === version) return known.entry;
    const page = await readPage(folder, "/");
    const entry =
      page &&
      /<script type="module"[^>]* src="([^"]+)"/.exec(
        String(page.content),
      )?.[1];
    known = { version, entry };
    return entry;
  };
}
