import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

export type Content = string | Buffer;

const smallest = 1024;

const brotli = promisify(brotliCompress);
const zip = promisify(gzip);

// Pictures and fonts are already compressed.
const isText = (type: string) => /^text\/|json\b|\bsvg\b/.test(type);

// The best format that a browser accepts, unless it refuses it with q=0.
function chosen(accepted: string | string[] = "") {
  const names = new Set(
    String(accepted)
      .split(",")
      .map((part) =>
        part
          .trim()
          .toLowerCase()
          .split(/\s*;\s*/),
      )
      .filter(([, q]) => !q || Number(q.replace("q=", "")) > 0)
      .map(([name]) => name),
  );
  return (["br", "gzip"] as const).find((name) => names.has(name));
}

// The quality is for speed, because each answer is new.
export async function compress(
  accepted: string | string[] | undefined,
  type: string,
  content: Content,
): Promise<{ headers: Record<string, string>; content: Content }> {
  if (!isText(type)) return { headers: {}, content };
  const format = chosen(accepted);
  const headers = { Vary: "Accept-Encoding" };
  if (!format || Buffer.byteLength(content) < smallest)
    return { headers, content };
  return {
    headers: { ...headers, "Content-Encoding": format },
    content:
      format === "br"
        ? await brotli(content, {
            params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
          })
        : await zip(content),
  };
}
