/**
 * Draws the README's architecture diagrams in the logo's style, 1-bit ink on
 * paper with ordered dithering, as one SVG per platform and theme in
 * `assets/`. The layout is drawn by hand on a pixel grid: move a box, and move
 * the edges that touch it.
 *
 *     vp run diagrams
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Effect, FileSystem as Files } from "effect";

type Kind = "actor" | "service" | "compute" | "store";

interface Box {
  readonly kind: Kind;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly title: string;
  readonly sub: string;
}

type Point = readonly [number, number];

interface Label {
  readonly text: string;
  readonly at: Point;
  readonly anchor: "start" | "middle" | "end";
}

interface Edge {
  readonly points: ReadonlyArray<Point>;
  readonly arrow?: boolean;
  readonly dotted?: boolean;
  readonly label?: Label;
}

interface Region {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly title: string;
}

interface Diagram {
  readonly file: string;
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly platform: Region;
  readonly storage: Region;
  readonly boxes: ReadonlyArray<Box>;
  readonly edges: ReadonlyArray<Edge>;
}

/** The logo's two inks. */
const themes = {
  light: { ink: "#141414", paper: "#F1EEE6" },
  dark: { ink: "#F1EEE6", paper: "#141414" },
} as const;

const boxHeight = 52;
const shadow = 4;
const titleSize = 13;
const subSize = 11;
const fontFamily = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace";

const box = (kind: Kind, x: number, y: number, w: number, title: string, sub: string): Box => ({
  kind,
  x,
  y,
  w,
  title,
  sub,
});

const label = (text: string, at: Point, anchor: Label["anchor"] = "start"): Label => ({
  text,
  at,
  anchor,
});

const escapeXml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** The width a monospace font gives `text` at `size`: 0.6 em a character. */
const textWidth = (text: string, size: number) => text.length * size * 0.6;

const patterns = (ink: string) => `<defs>
<pattern id="dither50" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="2" height="2" fill="${ink}"/><rect x="2" y="2" width="2" height="2" fill="${ink}"/></pattern>
<pattern id="dither12" width="8" height="4" patternUnits="userSpaceOnUse"><rect width="2" height="2" fill="${ink}"/><rect x="4" y="2" width="2" height="2" fill="${ink}"/></pattern>
</defs>`;

const drawBox = ({ kind, x, y, w, title, sub }: Box, ink: string, paper: string) => {
  const h = boxHeight;
  const lid = kind === "store" ? 8 : 0;
  const text = kind === "compute" ? paper : ink;
  const parts = [
    kind === "actor"
      ? ""
      : `<rect x="${x + shadow}" y="${y + shadow}" width="${w}" height="${h}" fill="url(#dither50)"/>`,
    `<rect x="${x + 1}" y="${y + 1}" width="${w - 2}" height="${h - 2}" fill="${kind === "compute" ? ink : paper}" stroke="${ink}" stroke-width="2"${kind === "actor" ? ' stroke-dasharray="4 4"' : ""}/>`,
    lid === 0
      ? ""
      : `<rect x="${x + 2}" y="${y + 2}" width="${w - 4}" height="${lid}" fill="url(#dither50)"/><rect x="${x}" y="${y + lid + 2}" width="${w}" height="2" fill="${ink}"/>`,
    `<text x="${x + w / 2}" y="${y + lid / 2 + 22}" text-anchor="middle" font-size="${titleSize}" font-weight="700" fill="${text}">${escapeXml(title)}</text>`,
    `<text x="${x + w / 2}" y="${y + lid / 2 + 39}" text-anchor="middle" font-size="${subSize}" fill="${text}">${escapeXml(sub)}</text>`,
  ];
  return parts.join("");
};

/** A pixel arrowhead whose tip is `to`, pointing away from `from`. */
const arrowhead = ([fx, fy]: Point, [tx, ty]: Point, ink: string) => {
  const [dx, dy] = [Math.sign(tx - fx), Math.sign(ty - fy)];
  const [bx, by] = [tx - dx * 8, ty - dy * 8];
  const [px, py] = [dy * 5, dx * 5];
  return `<path d="M${tx} ${ty}L${bx + px} ${by + py}L${bx - px} ${by - py}Z" fill="${ink}"/>`;
};

const drawLabel = ({ text, at: [x, y], anchor }: Label, ink: string, paper: string) => {
  const w = textWidth(text, subSize) + 6;
  const left = anchor === "start" ? x - 3 : anchor === "middle" ? x - w / 2 : x - w + 3;
  return `<rect x="${left}" y="${y - 10}" width="${w}" height="14" fill="${paper}"/><text x="${x}" y="${y}" text-anchor="${anchor}" font-size="${subSize}" fill="${ink}">${escapeXml(text)}</text>`;
};

/** An edge, over a paper halo that keeps it legible across dither and borders. */
const drawEdge = ({ points, arrow = true, dotted = false }: Edge, ink: string, paper: string) => {
  const path = points.map(([x, y], index) => `${index === 0 ? "M" : "L"}${x} ${y}`).join("");
  const line = `<path d="${path}" fill="none" stroke="${paper}" stroke-width="6"/><path d="${path}" fill="none" stroke="${ink}" stroke-width="2"${dotted ? ' stroke-dasharray="2 4"' : ""}/>`;
  const [from, to] = [points.at(-2), points.at(-1)];
  return arrow && from !== undefined && to !== undefined ? line + arrowhead(from, to, ink) : line;
};

const drawPlatform = ({ x, y, w, h, title }: Region, ink: string, paper: string) => {
  const tab = textWidth(title, 12) + title.length + 16;
  return [
    `<rect x="${x + 6}" y="${y + 6}" width="${w}" height="${h}" fill="url(#dither50)"/>`,
    `<rect x="${x + 1}" y="${y + 1}" width="${w - 2}" height="${h - 2}" fill="${paper}" stroke="${ink}" stroke-width="2"/>`,
    `<rect x="${x}" y="${y - 18}" width="${tab}" height="20" fill="${ink}"/>`,
    `<text x="${x + 8}" y="${y - 4}" font-size="12" font-weight="700" letter-spacing="1" fill="${paper}">${escapeXml(title)}</text>`,
  ].join("");
};

const drawStorage = ({ x, y, w, h, title }: Region, ink: string, paper: string) =>
  `<rect x="${x + 1}" y="${y + 1}" width="${w - 2}" height="${h - 2}" fill="url(#dither12)" stroke="${ink}" stroke-width="2" stroke-dasharray="2 4"/>` +
  drawLabel(label(title, [x + 10, y + 14]), ink, paper);

const render = (
  diagram: Diagram,
  { ink, paper }: { readonly ink: string; readonly paper: string },
) =>
  [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${diagram.width} ${diagram.height}" width="${diagram.width}" height="${diagram.height}" shape-rendering="crispEdges" font-family="${fontFamily}">`,
    `<title>${escapeXml(diagram.title)}</title>`,
    patterns(ink),
    `<rect width="${diagram.width}" height="${diagram.height}" fill="${paper}"/>`,
    drawPlatform(diagram.platform, ink, paper),
    drawStorage(diagram.storage, ink, paper),
    ...diagram.edges.map((edge) => drawEdge(edge, ink, paper)),
    ...diagram.boxes.map((node) => drawBox(node, ink, paper)),
    ...diagram.edges.flatMap((edge) =>
      edge.label === undefined ? [] : [drawLabel(edge.label, ink, paper)],
    ),
    "</svg>",
    "",
  ].join("\n");

const cloudflare: Diagram = {
  file: "architecture-cloudflare",
  title: "toth on Cloudflare",
  width: 800,
  height: 572,
  platform: { x: 24, y: 100, w: 752, h: 360, title: "CLOUDFLARE" },
  storage: { x: 44, y: 330, w: 540, h: 106, title: "STORAGE" },
  boxes: [
    box("actor", 150, 24, 160, "AI agent", "MCP client"),
    box("actor", 390, 24, 160, "Sender", "any mail server"),
    box("service", 155, 140, 150, "Access", "sign-in, tokens"),
    box("service", 390, 140, 160, "Email Routing", "the whole domain"),
    box("compute", 250, 244, 200, "Worker", "MCP + email handler"),
    box("service", 565, 244, 150, "Email Sending", "sending domain"),
    box("store", 64, 358, 130, "R2", "files, uploads"),
    box("store", 214, 358, 150, "D1", "inbox directory"),
    box("store", 384, 358, 180, "Durable Objects", "messages, per inbox"),
    box("actor", 565, 496, 150, "Recipient", "any mail server"),
  ],
  edges: [
    {
      points: [
        [230, 76],
        [230, 140],
      ],
      label: label("MCP over HTTP", [238, 120]),
    },
    {
      points: [
        [470, 76],
        [470, 140],
      ],
      label: label("SMTP", [478, 120]),
    },
    {
      points: [
        [280, 192],
        [280, 244],
      ],
    },
    {
      points: [
        [420, 192],
        [420, 244],
      ],
    },
    {
      points: [
        [450, 270],
        [565, 270],
      ],
    },
    {
      points: [
        [350, 296],
        [350, 316],
      ],
      arrow: false,
    },
    {
      points: [
        [129, 316],
        [474, 316],
      ],
      arrow: false,
    },
    {
      points: [
        [129, 316],
        [129, 358],
      ],
    },
    {
      points: [
        [289, 316],
        [289, 358],
      ],
    },
    {
      points: [
        [474, 316],
        [474, 358],
      ],
    },
    {
      points: [
        [640, 296],
        [640, 496],
      ],
      label: label("SMTP", [648, 482]),
    },
    {
      points: [
        [150, 50],
        [12, 50],
        [12, 384],
        [64, 384],
      ],
      dotted: true,
      label: label("presigned links", [24, 44]),
    },
  ],
};

const aws: Diagram = {
  file: "architecture-aws",
  title: "toth on AWS",
  width: 840,
  height: 674,
  platform: { x: 24, y: 100, w: 792, h: 462, title: "AWS" },
  storage: { x: 42, y: 424, w: 594, h: 114, title: "STORAGE" },
  boxes: [
    box("actor", 170, 24, 160, "AI agent", "MCP client"),
    box("actor", 480, 24, 160, "Sender", "any mail server"),
    box("service", 48, 140, 170, "Cognito", "user pool, clients"),
    box("service", 485, 140, 150, "SES receiving", "receipt rule"),
    box("service", 652, 140, 140, "Route 53", "hosted zone"),
    box("service", 58, 244, 150, "CloudFront", "signed links"),
    box("store", 480, 244, 160, "S3 Inbound", "raw mail, 7 days"),
    box("compute", 230, 348, 200, "Lambda", "MCP + receipt handler"),
    box("service", 605, 348, 150, "SES sending", "sending domain"),
    box("store", 58, 462, 150, "S3 Attachments", "files, uploads"),
    box("store", 250, 462, 160, "Aurora DSQL", "inboxes, messages"),
    box("store", 440, 462, 180, "SQS FailedReceipts", "events to replay"),
    box("actor", 605, 598, 150, "Recipient", "any mail server"),
  ],
  edges: [
    {
      points: [
        [290, 76],
        [290, 348],
      ],
      label: label("MCP, bearer token", [282, 226], "end"),
    },
    {
      points: [
        [170, 62],
        [133, 62],
        [133, 140],
      ],
      label: label("token", [141, 124]),
    },
    {
      points: [
        [170, 38],
        [12, 38],
        [12, 270],
        [58, 270],
      ],
      dotted: true,
      label: label("up/download links", [24, 32]),
    },
    {
      points: [
        [12, 270],
        [12, 488],
        [58, 488],
      ],
      dotted: true,
    },
    {
      points: [
        [560, 76],
        [560, 140],
      ],
      label: label("SMTP", [568, 124]),
    },
    {
      points: [
        [640, 50],
        [722, 50],
        [722, 140],
      ],
      dotted: true,
      label: label("MX lookup", [730, 124]),
    },
    {
      points: [
        [560, 192],
        [560, 244],
      ],
      label: label("stores first", [568, 226]),
    },
    {
      points: [
        [485, 166],
        [390, 166],
        [390, 348],
      ],
      label: label("then invokes", [437, 160], "middle"),
    },
    {
      points: [
        [560, 296],
        [560, 366],
        [430, 366],
      ],
      label: label("raw message", [495, 360], "middle"),
    },
    {
      points: [
        [430, 390],
        [605, 390],
      ],
    },
    {
      points: [
        [680, 400],
        [680, 598],
      ],
      label: label("SMTP", [688, 584]),
    },
    {
      points: [
        [133, 296],
        [133, 462],
      ],
    },
    {
      points: [
        [250, 400],
        [250, 444],
        [180, 444],
        [180, 462],
      ],
    },
    {
      points: [
        [330, 400],
        [330, 462],
      ],
    },
    {
      points: [
        [410, 400],
        [410, 444],
        [530, 444],
        [530, 462],
      ],
      dotted: true,
      label: label("after retries", [470, 438], "middle"),
    },
  ],
};

NodeRuntime.runMain(
  Effect.gen(function* () {
    const files = yield* Files.FileSystem;
    for (const diagram of [cloudflare, aws]) {
      yield* files.writeFileString(`assets/${diagram.file}.svg`, render(diagram, themes.light));
      yield* files.writeFileString(`assets/${diagram.file}-dark.svg`, render(diagram, themes.dark));
    }
  }).pipe(Effect.provide(NodeServices.layer)),
);
