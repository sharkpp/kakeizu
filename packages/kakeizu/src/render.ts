import { layoutKakeizu } from "./layout.js";
import { parseKakeizu } from "./parser.js";
import type {
  Ast,
  Diagnostic,
  Layout,
  LayoutEdge,
  Notation,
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
  emphasis: string;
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
    emphasis: "#d9ecec",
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
    emphasis: "#cfe8e2",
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
    emphasis: "#f3e2c7",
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
    emphasis: "#d3e6f2",
  },
};

interface Stroke {
  lines: 1 | 2;
  dash?: string;
  mark?: "x";
}

const SOLID: Stroke = { lines: 1 };
const DOUBLE: Stroke = { lines: 2 };
const DASHED: Stroke = { lines: 1, dash: "6 4" };
const DOTTED: Stroke = { lines: 1, dash: "2 4" };
const DASH_DOT: Stroke = { lines: 1, dash: "8 3 2 3" };

/**
 * Line style for an edge under a notation. Japanese family trees draw
 * marriage as a double line and adoption as a double line (japanese), or
 * both as dotted lines (japanese-dotted, common in clan genealogies).
 */
function edgeStroke(edge: LayoutEdge, notation: Notation): Stroke {
  if (edge.kind === "partner") {
    switch (notation) {
      case "japanese":
        if (edge.style === "married" || edge.style === "widowed") return DOUBLE;
        if (edge.style === "divorced") return { lines: 2, mark: "x" };
        if (edge.style === "separated") return { lines: 2, dash: "6 4" };
        if (edge.style === "partner") return SOLID;
        return DOTTED;
      case "japanese-dotted":
        if (edge.style === "divorced") return { lines: 1, dash: "2 4", mark: "x" };
        return DOTTED;
      default:
        if (edge.style === "divorced" || edge.style === "separated") return DASHED;
        if (edge.style === "unknown") return DOTTED;
        return SOLID;
    }
  }
  switch (edge.style) {
    case "adopted":
      return notation === "japanese" ? DOUBLE : notation === "japanese-dotted" ? DOTTED : DASHED;
    case "step":
      return notation === "japanese-dotted" ? DASHED : DOTTED;
    case "foster":
      return DASH_DOT;
    case "unknown":
      return DOTTED;
    default:
      return SOLID;
  }
}

type Point = { x: number; y: number };

/** Interior crossings between two axis-aligned segments. */
function segmentCrossing(a1: Point, a2: Point, b1: Point, b2: Point): Point | null {
  const aVertical = a1.x === a2.x;
  const bVertical = b1.x === b2.x;
  if (aVertical === bVertical) return null;
  const v = aVertical ? [a1, a2] : [b1, b2];
  const h = aVertical ? [b1, b2] : [a1, a2];
  const x = v[0].x;
  const y = h[0].y;
  const between = (value: number, p: number, q: number) =>
    value > Math.min(p, q) + 1 && value < Math.max(p, q) - 1;
  if (between(x, h[0].x, h[1].x) && between(y, v[0].y, v[1].y)) {
    return { x, y };
  }
  return null;
}

/**
 * Crossings of one segment with segments of other edges. Edges of the
 * same union share junctions and trunks by design, so they are exempt.
 * Only the segment running along the generation axis hops; the crossed
 * segment stays straight, so exactly one hop appears per crossing.
 */
function segmentCrossings(
  edge: LayoutEdge,
  from: Point,
  to: Point,
  allEdges: LayoutEdge[],
  mainVertical: boolean,
): { point: Point; distance: number }[] {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (length === 0) return [];
  const vertical = from.x === to.x;
  const horizontal = from.y === to.y;
  if (!vertical && !horizontal) return [];
  if (vertical !== mainVertical) return [];
  const crossings: { point: Point; distance: number }[] = [];
  for (const other of allEdges) {
    if (other === edge || other.unionIndex === edge.unionIndex) continue;
    for (let j = 1; j < other.points.length; j++) {
      const crossing = segmentCrossing(from, to, other.points[j - 1], other.points[j]);
      if (crossing) {
        crossings.push({
          point: crossing,
          distance: Math.hypot(crossing.x - from.x, crossing.y - from.y),
        });
      }
    }
  }
  crossings.sort((a, b) => a.distance - b.distance);
  // Merge crossings at (nearly) the same spot, e.g. a double line.
  return crossings.filter((c, i) => i === 0 || c.distance - crossings[i - 1].distance > 4);
}

/**
 * A polyline as a path with rounded corners, offset perpendicular by
 * `offset` (for double lines), hopping over crossed lines with a small
 * semicircle instead of touching them. No right-angle corners and no
 * crossing drawn as an intersection.
 */
function polylinePath(
  edge: LayoutEdge,
  allEdges: LayoutEdge[],
  mainVertical: boolean,
  offset: number,
): string {
  const points = edge.points;
  if (points.length < 2) return "";
  // Offset points: miter joins for orthogonal corners.
  const normals: Point[] = [];
  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i - 1].x;
    const dy = points[i].y - points[i - 1].y;
    const length = Math.hypot(dx, dy) || 1;
    normals.push({ x: -dy / length, y: dx / length });
  }
  const offsetPoints: Point[] = points.map((point, i) => {
    if (offset === 0) return point;
    const n1 = normals[Math.max(0, i - 1)];
    const n2 = normals[Math.min(normals.length - 1, i)];
    if (i === 0) return { x: point.x + n2.x * offset, y: point.y + n2.y * offset };
    if (i === points.length - 1) {
      return { x: point.x + n1.x * offset, y: point.y + n1.y * offset };
    }
    return {
      x: point.x + (n1.x + n2.x) * offset,
      y: point.y + (n1.y + n2.y) * offset,
    };
  });

  // A corner that lands in the middle of another edge's segment is a
  // T-junction (three-way fork): keep it sharp, no rounding there.
  const isTJunction = (point: Point): boolean => {
    for (const other of allEdges) {
      if (other === edge) continue;
      for (let j = 1; j < other.points.length; j++) {
        const a = other.points[j - 1];
        const b = other.points[j];
        const crossProduct = (point.x - a.x) * (b.y - a.y) - (point.y - a.y) * (b.x - a.x);
        if (Math.abs(crossProduct) > 0.5) continue;
        const dot = (point.x - a.x) * (point.x - b.x) + (point.y - a.y) * (point.y - b.y);
        if (dot < -1) return true;
      }
    }
    return false;
  };
  const cornerRadius = 9;
  const hopRadius = 7;
  let d = `M ${num(offsetPoints[0].x)} ${num(offsetPoints[0].y)}`;
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1];
    const to = points[i];
    const oTo = offsetPoints[i];
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    if (length === 0) continue;
    const ux = (to.x - from.x) / length;
    const uy = (to.y - from.y) / length;
    const normal = normals[i - 1];
    const px = normal.x * offset;
    const py = normal.y * offset;
    // Corner trims at both ends of this segment.
    const prevLength =
      i > 1 ? Math.hypot(from.x - points[i - 2].x, from.y - points[i - 2].y) : Infinity;
    const nextLength =
      i < points.length - 1 ? Math.hypot(points[i + 1].x - to.x, points[i + 1].y - to.y) : Infinity;
    const startTrim =
      i > 1 && !isTJunction(from) ? Math.min(cornerRadius, prevLength / 2, length / 2) : 0;
    const endTrim =
      i < points.length - 1 && !isTJunction(to)
        ? Math.min(cornerRadius, length / 2, nextLength / 2)
        : 0;
    for (const { point, distance } of segmentCrossings(edge, from, to, allEdges, mainVertical)) {
      if (distance <= startTrim + hopRadius + 1) continue;
      if (distance >= length - endTrim - hopRadius - 1) continue;
      d += ` L ${num(point.x + px - ux * hopRadius)} ${num(point.y + py - uy * hopRadius)}`;
      d += ` A ${hopRadius} ${hopRadius} 0 0 1 ${num(point.x + px + ux * hopRadius)} ${num(point.y + py + uy * hopRadius)}`;
    }
    if (endTrim > 0) {
      d += ` L ${num(oTo.x - ux * endTrim)} ${num(oTo.y - uy * endTrim)}`;
      const nextUx = (points[i + 1].x - to.x) / (nextLength || 1);
      const nextUy = (points[i + 1].y - to.y) / (nextLength || 1);
      d += ` Q ${num(oTo.x)} ${num(oTo.y)} ${num(oTo.x + nextUx * endTrim)} ${num(oTo.y + nextUy * endTrim)}`;
    } else {
      d += ` L ${num(oTo.x)} ${num(oTo.y)}`;
    }
  }
  return d;
}

/** Path for a single-line edge, with rounded corners and hops. */
function edgePath(edge: LayoutEdge, allEdges: LayoutEdge[], mainVertical: boolean): string {
  return polylinePath(edge, allEdges, mainVertical, 0);
}

/** Offset paths for double lines, with rounded corners and hops. */
function doubleLinePaths(
  edge: LayoutEdge,
  allEdges: LayoutEdge[],
  mainVertical: boolean,
): string[] {
  return [-2.6, 2.6]
    .map((offset) => polylinePath(edge, allEdges, mainVertical, offset))
    .filter((d) => d !== "");
}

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
  const parts = [date.year < 0 ? `BC${-date.year}` : String(date.year)];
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

function yearLabel(year: number): string {
  return year < 0 ? `BC${-year}` : String(year);
}

/** Life-span chart （人物年表）: bars, time axis, tick grid, labels. */
function renderTimeline(parts: string[], layout: Layout, theme: Theme): void {
  const tl = layout.timeline!;
  const horizontal = tl.orientation === "horizontal";
  // Grid lines and tick labels.
  for (const tick of tl.ticks) {
    if (horizontal) {
      parts.push(
        `<line x1="${num(tick.pos)}" y1="${num(tl.laneStart - 6)}" x2="${num(tick.pos)}" ` +
          `y2="${num(tl.laneEnd)}" stroke="${theme.nodeBorder}" stroke-width="0.7" opacity="0.45"/>`,
        `<text x="${num(tick.pos)}" y="${num(tl.laneStart - 12)}" text-anchor="middle" ` +
          `font-size="12" fill="${theme.subtext}">${yearLabel(tick.year)}</text>`,
      );
    } else {
      parts.push(
        `<line x1="${num(tl.laneStart - 6)}" y1="${num(tick.pos)}" x2="${num(tl.laneEnd)}" ` +
          `y2="${num(tick.pos)}" stroke="${theme.nodeBorder}" stroke-width="0.7" opacity="0.45"/>`,
        `<text x="${num(tl.laneStart - 12)}" y="${num(tick.pos + 4)}" text-anchor="end" ` +
          `font-size="12" fill="${theme.subtext}">${yearLabel(tick.year)}</text>`,
      );
    }
  }
  layout.nodes.forEach((node, index) => {
    const person = node.person;
    const accent = person.color ?? theme[person.gender];
    const birthKnown = Boolean(person.birth && !person.birth.unknown);
    const deathKnown = Boolean(person.death && !person.death.unknown);
    const fadeStart = !birthKnown || Boolean(person.birth?.circa);
    const fadeEnd = !deathKnown || Boolean(person.death?.circa);
    const age = birthKnown && deathKnown ? person.death!.year - person.birth!.year : null;
    const nameLabel = age !== null ? `${person.name}（${age}）` : person.name;
    parts.push(`<g data-person-id="${escapeXml(person.id)}">`);
    parts.push(`<title>${escapeXml(person.name)}</title>`);
    // Bar with faded ends for circa / unknown dates.
    const gradId = `tl-fade-${index}`;
    const fadeLen = Math.min(20, (horizontal ? node.width : node.height) / 3);
    const stops: string[] = [];
    if (fadeStart) stops.push(`<stop offset="0" stop-color="${accent}" stop-opacity="0.08"/>`);
    stops.push(
      `<stop offset="${fadeStart ? Math.min(0.5, fadeLen / Math.max(1, horizontal ? node.width : node.height)) : 0}" stop-color="${accent}" stop-opacity="0.92"/>`,
    );
    stops.push(
      `<stop offset="${fadeEnd ? Math.max(0.5, 1 - fadeLen / Math.max(1, horizontal ? node.width : node.height)) : 1}" stop-color="${accent}" stop-opacity="0.92"/>`,
    );
    if (fadeEnd) stops.push(`<stop offset="1" stop-color="${accent}" stop-opacity="0.08"/>`);
    parts.push(
      `<defs><linearGradient id="${gradId}" x1="0" y1="0" x2="${horizontal ? 1 : 0}" y2="${horizontal ? 0 : 1}">${stops.join("")}</linearGradient></defs>`,
      `<rect x="${num(node.x)}" y="${num(node.y)}" width="${num(node.width)}" height="${num(node.height)}" rx="4" fill="url(#${gradId})"/>`,
    );
    const birthLabel = birthKnown ? formatDate(person.birth!) : null;
    const deathLabel = deathKnown ? formatDate(person.death!) : null;
    if (horizontal) {
      const labelY = node.cy + 5;
      // Name after the bar end; before the start when space runs out.
      if (node.x + node.width + 10 + textWidth(nameLabel, 14) <= layout.width - 8) {
        parts.push(
          `<text x="${num(node.x + node.width + 10)}" y="${num(labelY)}" font-size="14" ` +
            `font-weight="bold" fill="${theme.text}">${escapeXml(nameLabel)}</text>`,
        );
      } else {
        parts.push(
          `<text x="${num(node.x - 10)}" y="${num(labelY)}" text-anchor="end" font-size="14" ` +
            `font-weight="bold" fill="${theme.text}">${escapeXml(nameLabel)}</text>`,
        );
      }
      if (birthLabel) {
        parts.push(
          `<text x="${num(node.x)}" y="${num(node.y - 4)}" font-size="11" fill="${theme.subtext}">${escapeXml(birthLabel)}</text>`,
        );
      }
      if (deathLabel) {
        parts.push(
          `<text x="${num(node.x + node.width)}" y="${num(node.y - 4)}" text-anchor="end" font-size="11" fill="${theme.subtext}">${escapeXml(deathLabel)}</text>`,
        );
      }
    } else {
      // Vertical bar: name written vertically inside when it fits,
      // otherwise below the bar.
      const chars = [...nameLabel];
      if (node.height >= chars.length * 17 + 12) {
        const startY = node.y + 16;
        chars.forEach((ch, i) => {
          parts.push(
            `<text x="${num(node.cx)}" y="${num(startY + i * 17)}" text-anchor="middle" ` +
              `font-size="14" font-weight="bold" fill="#ffffff">${escapeXml(ch)}</text>`,
          );
        });
      } else {
        chars.forEach((ch, i) => {
          parts.push(
            `<text x="${num(node.cx)}" y="${num(node.y + node.height + (deathLabel ? 36 : 18) + i * 17)}" text-anchor="middle" ` +
              `font-size="14" font-weight="bold" fill="${theme.text}">${escapeXml(ch)}</text>`,
          );
        });
      }
      if (birthLabel) {
        parts.push(
          `<text x="${num(node.cx)}" y="${num(node.y - 6)}" text-anchor="middle" font-size="11" fill="${theme.subtext}">${escapeXml(birthLabel)}</text>`,
        );
      }
      if (deathLabel) {
        parts.push(
          `<text x="${num(node.cx)}" y="${num(node.y + node.height + 15)}" text-anchor="middle" font-size="11" fill="${theme.subtext}">${escapeXml(deathLabel)}</text>`,
        );
      }
    }
    parts.push("</g>");
  });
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
  const notation = options.notation ?? ast.notation;
  const writing = options.writing ?? ast.writing;
  const title = options.title === false ? undefined : (options.title ?? ast.title);
  const layout = layoutKakeizu(ast, {
    ...options,
    writing,
    includeTitle: Boolean(title),
    includeLegend: options.legend ?? ast.legend,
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
  const desc = layout.timeline
    ? `${ast.persons.length}人の人物年表`
    : `${ast.persons.length}人の家系図`;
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

  if (layout.timeline) {
    renderTimeline(parts, layout, theme);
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

  const mainVertical = layout.direction === "top-down" || layout.direction === "bottom-up";
  const strokeAttrs = (stroke: Stroke, auxiliary?: boolean) =>
    `fill="none" stroke="${theme.edge}" stroke-width="1.6"` +
    (stroke.dash ? ` stroke-dasharray="${stroke.dash}"` : "") +
    (auxiliary ? ' opacity="0.65"' : "");
  for (const edge of layout.edges) {
    const stroke = edgeStroke(edge, notation);
    if (stroke.lines === 2) {
      for (const d of doubleLinePaths(edge, layout.edges, mainVertical)) {
        parts.push(`<path d="${d}" ${strokeAttrs(stroke, edge.auxiliary)}/>`);
      }
    } else {
      parts.push(
        `<path d="${edgePath(edge, layout.edges, mainVertical)}" ${strokeAttrs(stroke, edge.auxiliary)}/>`,
      );
    }
    if (stroke.mark === "x" && edge.points.length >= 2) {
      const [a, b] = edge.points;
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const r = 5;
      parts.push(
        `<path d="M ${num(mx - r)} ${num(my - r)} L ${num(mx + r)} ${num(my + r)} ` +
          `M ${num(mx - r)} ${num(my + r)} L ${num(mx + r)} ${num(my - r)}" ` +
          `fill="none" stroke="${theme.edge}" stroke-width="1.6"/>`,
      );
    }
  }

  const squareFill: Record<string, string> = {
    male: "#dbeafe",
    female: "#fde2e8",
    other: "#e6e0f5",
    unknown: "#e8eaed",
  };
  for (const node of layout.nodes) {
    const person = node.person;
    const accent = person.color ?? theme[person.gender];
    parts.push(`<g data-person-id="${escapeXml(person.id)}">`);
    parts.push(`<title>${escapeXml(person.name)}</title>`);
    if (person.badge) {
      parts.push(
        `<text x="${num(node.x + 11)}" y="${num(node.y - 6)}" text-anchor="middle" ` +
          `font-size="16" font-weight="bold" fill="${theme.text}">` +
          `${escapeXml(person.badge)}</text>`,
      );
    }
    if (person.shape === "square") {
      // Small unlabelled square, as used for unnamed spouses in Japanese
      // genealogy charts. The name stays available as a tooltip.
      parts.push(
        `<rect x="${num(node.x)}" y="${num(node.y)}" width="${num(node.width)}" ` +
          `height="${num(node.height)}" rx="3" fill="${person.color ?? squareFill[person.gender]}" ` +
          `stroke="${accent}" stroke-width="1.4"/>`,
      );
      parts.push("</g>");
      continue;
    }
    parts.push(
      `<rect x="${num(node.x)}" y="${num(node.y)}" width="${num(node.width)}" ` +
        `height="${num(node.height)}" rx="8" ` +
        `fill="${person.emphasis ? theme.emphasis : theme.nodeBackground}" ` +
        `stroke="${theme.nodeBorder}" stroke-width="1.4"/>`,
    );
    if (writing === "vertical") {
      const columns = person.name.split("\n").slice(0, 2);
      const note = person.note?.split("\n")[0];
      const charSize = 16;
      // A stretched box (partner in an earlier generation) stretches
      // the name column with it, within reason.
      const step = Math.min(
        36,
        Math.max(
          19,
          (node.height - 18) /
            Math.max(1, [...columns[0]].length + (note ? [...note].length + 1 : 0)),
        ),
      );
      const mainColumn = [...columns[0]];
      const noteChars = note ? [...note] : [];
      const totalChars = mainColumn.length + (noteChars.length ? noteChars.length + 1 : 0);
      const maxChars = Math.max(1, Math.floor((node.height - 14) / step));
      const startY = node.cy - ((Math.min(totalChars, maxChars) - 1) * step) / 2 + 6;
      const nameX = node.cx - (person.reading ? 7 : 0) + (columns.length > 1 ? 11 : 0);
      const drawColumn = (
        chars: string[],
        x: number,
        size: number,
        charStep: number,
        topY: number,
        fill: string,
        bold: boolean,
      ) => {
        // Brackets and similar glyphs rotate 90 degrees in vertical
        // writing, so （女帝） reads top-to-bottom as ︵女帝︶.
        const rotated = new Set("（）()「」『』【】〈〉《》［］[]｛｝{}ー〜~…‥");
        let cursorY = topY;
        chars.forEach((ch) => {
          const y = cursorY;
          // Brackets take a narrower advance, so no blank gap opens
          // before or after them.
          cursorY += rotated.has(ch) ? size * 0.72 : charStep;
          const transform = rotated.has(ch)
            ? ` transform="rotate(90 ${num(x)} ${num(y - size * 0.35)})"`
            : "";
          parts.push(
            `<text x="${num(x)}" y="${num(y)}" text-anchor="middle" ` +
              `font-size="${size}"${bold ? ' font-weight="bold"' : ""} fill="${fill}"${transform}>` +
              `${escapeXml(ch)}</text>`,
          );
        });
      };
      const shown = mainColumn.slice(0, maxChars);
      drawColumn(shown, nameX, charSize, step, startY, theme.text, true);
      if (columns.length > 1) {
        drawColumn(
          [...columns[1]].slice(0, maxChars),
          nameX - 22,
          charSize,
          step,
          startY,
          theme.text,
          true,
        );
      }
      if (noteChars.length) {
        const noteMax = Math.max(0, Math.floor((node.height - 20 - shown.length * step) / 15));
        drawColumn(
          noteChars.slice(0, noteMax),
          nameX,
          11.5,
          15,
          startY + shown.length * step + 12,
          theme.subtext,
          false,
        );
      }
      if (person.reading) {
        // Ruby distributed evenly over the name's height, centred on
        // it, instead of packed at the top.
        const rubyChars = [...person.reading];
        const nameSpan = Math.max(0, (shown.length - 1) * step);
        const rubyStep =
          rubyChars.length > 1
            ? Math.min(20, Math.max(10.5, nameSpan / (rubyChars.length - 1)))
            : 0;
        const rubySpan = (rubyChars.length - 1) * rubyStep;
        drawColumn(
          rubyChars,
          nameX + 19,
          10,
          rubyStep,
          startY + (nameSpan - rubySpan) / 2,
          theme.subtext,
          false,
        );
      }
      const span = lifeSpan(person.birth, person.death);
      if (span) {
        parts.push(
          `<text x="${num(node.cx)}" y="${num(node.y + node.height - 5)}" ` +
            `text-anchor="middle" font-size="9" fill="${theme.subtext}">` +
            `${escapeXml(fitText(span, 9, node.width - 6))}</text>`,
        );
      }
      parts.push("</g>");
      continue;
    }
    parts.push(
      `<rect x="${num(node.x)}" y="${num(node.y + 6)}" width="5" ` +
        `height="${num(node.height - 12)}" rx="2.5" fill="${accent}"/>`,
    );
    const nameLines = person.name.split("\n").slice(0, 2);
    const subLines: { text: string; size: number }[] = [];
    if (person.reading) subLines.push({ text: person.reading, size: 10 });
    const span = lifeSpan(person.birth, person.death);
    if (span) subLines.push({ text: span, size: 11 });
    if (person.note) subLines.push({ text: person.note.split("\n")[0], size: 11 });
    const totalLines = nameLines.length + subLines.length;
    const lineHeight = totalLines > 3 ? 15 : 19;
    const startY = node.cy - ((totalLines - 1) * lineHeight) / 2 + 5;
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
          `text-anchor="middle" font-size="${line.size}" fill="${theme.subtext}">` +
          `${escapeXml(fitText(line.text, line.size, node.width - 22))}</text>`,
      );
    });
    parts.push("</g>");
  }

  if (layout.legendHeight > 0) {
    const items: { label: string; stroke: Stroke }[] =
      notation === "japanese"
        ? [
            { label: "婚姻", stroke: DOUBLE },
            { label: "離婚", stroke: { lines: 2, mark: "x" } },
            { label: "実子", stroke: SOLID },
            { label: "養子", stroke: DOUBLE },
            { label: "継子・不明", stroke: DOTTED },
          ]
        : notation === "japanese-dotted"
          ? [
              { label: "婚姻", stroke: DOTTED },
              { label: "実子", stroke: SOLID },
              { label: "養子", stroke: DOTTED },
              { label: "継子", stroke: DASHED },
            ]
          : [
              { label: "婚姻", stroke: SOLID },
              { label: "離婚・別居", stroke: DASHED },
              { label: "実子", stroke: SOLID },
              { label: "養子", stroke: DASHED },
              { label: "継子・不明", stroke: DOTTED },
            ];
    const sampleWidth = 36;
    const itemWidths = items.map((item) => sampleWidth + 6 + textWidth(item.label, 11));
    const totalWidth = itemWidths.reduce((a, b) => a + b, 0) + (items.length - 1) * 18;
    const scale = Math.min(1, (layout.width - 32) / totalWidth);
    let x = (layout.width - totalWidth * scale) / 2;
    const y = layout.height - layout.legendHeight / 2;
    parts.push('<g data-legend="true">');
    items.forEach((item, i) => {
      const w = sampleWidth * scale;
      const fakeEdge: LayoutEdge = {
        kind: "partner",
        unionIndex: -1,
        style: "married",
        points: [
          { x, y },
          { x: x + w, y },
        ],
      };
      if (item.stroke.lines === 2) {
        for (const d of doubleLinePaths(fakeEdge, [], true)) {
          parts.push(`<path d="${d}" ${strokeAttrs(item.stroke)}/>`);
        }
      } else {
        parts.push(`<path d="${edgePath(fakeEdge, [], true)}" ${strokeAttrs(item.stroke)}/>`);
      }
      if (item.stroke.mark === "x") {
        const mx = x + w / 2;
        const r = 5;
        parts.push(
          `<path d="M ${num(mx - r)} ${num(y - r)} L ${num(mx + r)} ${num(y + r)} ` +
            `M ${num(mx - r)} ${num(y + r)} L ${num(mx + r)} ${num(y - r)}" ` +
            `fill="none" stroke="${theme.edge}" stroke-width="1.6"/>`,
        );
      }
      parts.push(
        `<text x="${num(x + w + 6)}" y="${num(y + 4)}" font-size="11" ` +
          `fill="${theme.subtext}">${escapeXml(item.label)}</text>`,
      );
      x += (itemWidths[i] + 18) * scale;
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
