import { layoutKakeizu } from "./layout.js";
import { parseKakeizu } from "./parser.js";
import type {
  Ast,
  Diagnostic,
  PartialDate,
  RenderOptions,
  RenderResult,
  ThemeName,
} from "./types.js";

interface Theme {
  background: string;
  nodeBackground: string;
  nodeBorder: string;
  text: string;
  subtext: string;
  edge: string;
  male: string;
  female: string;
  other: string;
  unknown: string;
}

const THEMES: Record<ThemeName, Theme> = {
  default: {
    background: "#ffffff",
    nodeBackground: "#ffffff",
    nodeBorder: "#9aa3ad",
    text: "#1c2430",
    subtext: "#5b6672",
    edge: "#6b7684",
    male: "#3b82c4",
    female: "#d1607a",
    other: "#7a6fd0",
    unknown: "#9aa3ad",
  },
  monochrome: {
    background: "#ffffff",
    nodeBackground: "#ffffff",
    nodeBorder: "#444444",
    text: "#111111",
    subtext: "#555555",
    edge: "#333333",
    male: "#111111",
    female: "#111111",
    other: "#111111",
    unknown: "#888888",
  },
  warm: {
    background: "#fdf8f0",
    nodeBackground: "#fffdf8",
    nodeBorder: "#c4a484",
    text: "#3d2c1e",
    subtext: "#8a715c",
    edge: "#a98a68",
    male: "#c47b3b",
    female: "#c44b4b",
    other: "#8a6d3b",
    unknown: "#b3a08c",
  },
  cool: {
    background: "#f2f7fb",
    nodeBackground: "#ffffff",
    nodeBorder: "#8fb0c4",
    text: "#16303f",
    subtext: "#55707f",
    edge: "#6d8ea3",
    male: "#2b7fb8",
    female: "#8a5fb0",
    other: "#2ba88a",
    unknown: "#93a9b5",
  },
};

const DASH: Record<string, string | undefined> = {
  married: undefined,
  partner: undefined,
  widowed: undefined,
  divorced: "6 4",
  separated: "6 4",
  unknown: "2 4",
  biological: undefined,
  adopted: "6 4",
  step: "2 4",
  foster: "8 3 2 3",
};

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function num(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/** Rough text width: full-width characters count as 1em. */
function textWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    const wide =
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe4f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0x20000 && code <= 0x3fffd);
    width += fontSize * (wide ? 1 : ch === " " ? 0.3 : 0.55);
  }
  return width;
}

function fitText(text: string, fontSize: number, maxWidth: number): string {
  if (textWidth(text, fontSize) <= maxWidth) return text;
  let out = "";
  for (const ch of text) {
    if (textWidth(out + ch + "…", fontSize) > maxWidth) break;
    out += ch;
  }
  return out + "…";
}

function formatDate(date: PartialDate): string {
  if (date.unknown) return "?";
  const parts = [String(date.year)];
  if (date.month !== undefined) parts.push(String(date.month));
  if (date.day !== undefined) parts.push(String(date.day));
  return (date.circa ? "~" : "") + parts.join("/");
}

function lifeSpan(birth?: PartialDate, death?: PartialDate): string | null {
  if (!birth && !death) return null;
  if (birth && death) return `${formatDate(birth)}–${formatDate(death)}`;
  if (birth) return `${formatDate(birth)}–`;
  return `–${formatDate(death!)}`;
}

export function renderKakeizu(input: string | Ast, options: RenderOptions = {}): RenderResult {
  let ast: Ast | null;
  let diagnostics: Diagnostic[];
  if (typeof input === "string") {
    const parsed = parseKakeizu(input);
    ast = parsed.ast;
    diagnostics = parsed.diagnostics;
  } else {
    ast = input;
    diagnostics = [];
  }
  if (!ast) {
    return { svg: null, width: 0, height: 0, ast: null, layout: null, diagnostics };
  }

  const theme = THEMES[options.theme ?? ast.theme];
  const title = options.title === false ? undefined : (options.title ?? ast.title);
  const layout = layoutKakeizu(ast, {
    ...options,
    includeTitle: Boolean(title),
  });
  diagnostics = [...diagnostics, ...layout.diagnostics];
  const fontFamily =
    options.fontFamily ?? "'Hiragino Kaku Gothic ProN', 'Noto Sans JP', sans-serif";
  const background = options.background === false ? null : (options.background ?? theme.background);

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num(layout.width)}" ` +
      `height="${num(layout.height)}" viewBox="0 0 ${num(layout.width)} ${num(layout.height)}" ` +
      `role="img" font-family="${escapeXml(fontFamily)}">`,
  );
  const desc = `${ast.persons.length}人の家系図`;
  parts.push(`<title>${escapeXml(title ?? "家系図")}</title><desc>${escapeXml(desc)}</desc>`);
  if (background) {
    parts.push(
      `<rect x="0" y="0" width="${num(layout.width)}" height="${num(layout.height)}" fill="${escapeXml(background)}"/>`,
    );
  }
  if (title) {
    parts.push(
      `<text x="${num(layout.width / 2)}" y="34" text-anchor="middle" ` +
        `font-size="20" font-weight="bold" fill="${theme.text}">${escapeXml(title)}</text>`,
    );
  }

  for (const edge of layout.edges) {
    const dash = DASH[edge.style];
    const points = edge.points.map((p) => `${num(p.x)},${num(p.y)}`).join(" ");
    parts.push(
      `<polyline points="${points}" fill="none" stroke="${theme.edge}" ` +
        `stroke-width="1.6"${dash ? ` stroke-dasharray="${dash}"` : ""}` +
        `${edge.auxiliary ? ' opacity="0.65"' : ""}/>`,
    );
  }

  for (const node of layout.nodes) {
    const person = node.person;
    const accent = person.color ?? theme[person.gender];
    const nameLines = person.name.split("\n").slice(0, 2);
    const subLines: string[] = [];
    const span = lifeSpan(person.birth, person.death);
    if (span) subLines.push(span);
    if (person.note) subLines.push(person.note.split("\n")[0]);
    const totalLines = nameLines.length + subLines.length;
    const lineHeight = totalLines > 3 ? 16 : 19;
    const startY = node.cy - ((totalLines - 1) * lineHeight) / 2 + 5;

    parts.push(`<g data-person-id="${escapeXml(person.id)}">`);
    parts.push(
      `<rect x="${num(node.x)}" y="${num(node.y)}" width="${num(node.width)}" ` +
        `height="${num(node.height)}" rx="8" fill="${theme.nodeBackground}" ` +
        `stroke="${theme.nodeBorder}" stroke-width="1.4"/>`,
    );
    parts.push(
      `<rect x="${num(node.x)}" y="${num(node.y + 6)}" width="5" ` +
        `height="${num(node.height - 12)}" rx="2.5" fill="${accent}"/>`,
    );
    nameLines.forEach((line, i) => {
      parts.push(
        `<text x="${num(node.cx + 3)}" y="${num(startY + i * lineHeight)}" ` +
          `text-anchor="middle" font-size="15" font-weight="bold" fill="${theme.text}">` +
          `${escapeXml(fitText(line, 15, node.width - 22))}</text>`,
      );
    });
    subLines.forEach((line, i) => {
      parts.push(
        `<text x="${num(node.cx + 3)}" y="${num(startY + (nameLines.length + i) * lineHeight)}" ` +
          `text-anchor="middle" font-size="11" fill="${theme.subtext}">` +
          `${escapeXml(fitText(line, 11, node.width - 22))}</text>`,
      );
    });
    parts.push("</g>");
  }

  parts.push("</svg>");
  return {
    svg: parts.join("\n"),
    width: layout.width,
    height: layout.height,
    ast,
    layout,
    diagnostics,
  };
}
