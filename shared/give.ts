// How the service and the dashboard send what they have.
import { type IncomingMessage, type ServerResponse } from "node:http";
import { compress, type Content } from "./compress.ts";
import { partOf } from "./ranges.ts";

type Answer = { status: number; body: unknown };
type Picture = { type: string; content: Buffer };

export function giver(req: IncomingMessage, res: ServerResponse) {
  const accepted = req.headers["accept-encoding"];
  const end = async (status: number, type: string, content: Content) => {
    const packed = await compress(accepted, type, content);
    res.writeHead(status, { "Content-Type": type, ...packed.headers });
    res.end(packed.content);
  };
  const json = ({ status, body }: Answer) =>
    end(status, "application/json", JSON.stringify(body));
  // Only a video is asked for in parts.
  const film = async ({ content, type }: Picture) => {
    res.setHeader("Accept-Ranges", "bytes");
    const { length } = content;
    const part = partOf(req.headers.range, length);
    if (part === "whole") return end(200, type, content);
    if (part === "wrong") {
      res.setHeader("Content-Range", `bytes */${length}`);
      const body = { error: "This video has no such part." };
      return json({ status: 416, body });
    }
    const { from, to } = part;
    res.setHeader("Content-Range", `bytes ${from}-${to}/${length}`);
    return end(206, type, content.subarray(from, to + 1));
  };
  const give = (picture: Picture) =>
    picture.type.startsWith("video/")
      ? film(picture)
      : end(200, picture.type, picture.content);
  return { give, json };
}
