// The smallest files that are a video, with one part of each kind that Ducky reads.

const box = (name: string, ...parts: Buffer[]) => {
  const content = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(content.length + 8);
  head.write(name, 4, "latin1");
  return Buffer.concat([head, content]);
};

const longBox = (name: string, content: Buffer) => {
  const head = Buffer.alloc(16);
  head.writeUInt32BE(1);
  head.write(name, 4, "latin1");
  head.writeBigUInt64BE(BigInt(content.length + 16), 8);
  return Buffer.concat([head, content]);
};

function movieHead(seconds: number, version: 0 | 1) {
  const head = Buffer.alloc(version ? 32 : 20);
  head[0] = version;
  head.writeUInt32BE(1000, version ? 20 : 12);
  if (version) head.writeBigUInt64BE(BigInt(Math.round(seconds * 1000)), 24);
  else head.writeUInt32BE(Math.round(seconds * 1000), 16);
  return box("mvhd", head);
}

export function mp4(
  seconds = 2,
  {
    kind = "vide",
    long = false,
    pixels = 16,
    version = 0,
  }: { kind?: string; long?: boolean; pixels?: number; version?: 0 | 1 } = {},
) {
  const media = Buffer.alloc(pixels, 7);
  const handler = Buffer.alloc(24);
  handler.write(kind, 8, "latin1");
  return Buffer.concat([
    box("ftyp", Buffer.from("isom\0\0\0\0", "latin1")),
    long ? longBox("mdat", media) : box("mdat", media),
    box(
      "moov",
      movieHead(seconds, version),
      box("trak", box("mdia", box("hdlr", handler))),
    ),
  ]);
}

const element = (id: number[], content: Buffer, unknown = false) => {
  const size = Buffer.alloc(8);
  size.writeBigUInt64BE(BigInt(content.length));
  size[0] = 1;
  return Buffer.concat([
    Buffer.from(id),
    // Both forms of a size that nobody knows.
    unknown
      ? Buffer.from(
          content.length === 127
            ? [255]
            : [1, 255, 255, 255, 255, 255, 255, 255],
        )
      : size,
    content,
  ]);
};

const float = (value: number) => {
  const bytes = Buffer.alloc(8);
  bytes.writeDoubleBE(value);
  return bytes;
};

export function webm(
  // Without one, the file does not say it.
  seconds: number | undefined = 2,
  {
    doc = "webm",
    pixels = 16,
    scale,
    track = 1,
    unknown = false,
  }: {
    doc?: string;
    pixels?: number;
    scale?: number;
    track?: number;
    unknown?: boolean;
  } = {},
) {
  const scales = Buffer.alloc(4);
  scales.writeUInt32BE(scale ?? 0);
  return Buffer.concat([
    element([0x1a, 0x45, 0xdf, 0xa3], element([0x42, 0x82], Buffer.from(doc))),
    element(
      [0x18, 0x53, 0x80, 0x67],
      Buffer.concat([
        element(
          [0x15, 0x49, 0xa9, 0x66],
          Buffer.concat([
            ...(scale ? [element([0x2a, 0xd7, 0xb1], scales)] : []),
            ...(seconds >= 0
              ? [
                  element(
                    [0x44, 0x89],
                    float((seconds * 1e9) / (scale ?? 1_000_000)),
                  ),
                ]
              : []),
          ]),
        ),
        element(
          [0x16, 0x54, 0xae, 0x6b],
          element([0xae], element([0x83], Buffer.from([track]))),
        ),
        element([0x1f, 0x43, 0xb6, 0x75], Buffer.alloc(pixels, 7)),
      ]),
      unknown,
    ),
  ]);
}
