export const SPEC_VERSION = 1;

export type Direction = "top-down" | "bottom-up" | "left-right" | "right-left";
export type ThemeName = "default" | "monochrome" | "warm" | "cool";
export type Gender = "male" | "female" | "other" | "unknown";
export type UnionStatus = "married" | "partner" | "divorced" | "separated" | "widowed" | "unknown";
export type ChildRelation = "biological" | "adopted" | "step" | "foster" | "unknown";
/**
 * Line notation. `standard` is the renderer's own scheme; `japanese` is the
 * double-line convention used in Japanese family trees (marriage = double
 * line, adoption = double line); `japanese-dotted` is the dotted-line
 * convention common in Japanese clan genealogies (marriage and adoption
 * are dotted).
 */
export type Notation = "standard" | "japanese" | "japanese-dotted";
export type Writing = "horizontal" | "vertical";
/** `tree` draws a family tree; `timeline` draws a life-span chart (人物年表). */
export type Mode = "tree" | "timeline";
export type PersonShape = "box" | "square";

export interface Diagnostic {
  severity: "error" | "warning";
  code: string;
  message: string;
  line: number;
  column: number;
  endColumn: number;
}

export interface PartialDate {
  year: number;
  month?: number;
  day?: number;
  circa: boolean;
  /** Written explicitly as `unknown`. year is then 0. */
  unknown?: boolean;
  raw: string;
}

export interface Person {
  id: string;
  name: string;
  gender: Gender;
  birth?: PartialDate;
  death?: PartialDate;
  note?: string;
  color?: string;
  /** Furigana / reading of the name. */
  reading?: string;
  /** Short mark shown above the node, e.g. a circled number. */
  badge?: string;
  /** Highlight the node background (e.g. emperors, heads of house). */
  emphasis?: boolean;
  /** `square` draws a small unlabelled square (name kept for tooltips). */
  shape: PersonShape;
  /** Pinned generation (0-based). Layout never moves a pinned person. */
  generation?: number;
  line: number;
}

export interface Union {
  /** Null for an unnamed union; implicit unions get a generated id. */
  id: string | null;
  partners: [string, string] | [string];
  status: UnionStatus;
  since?: PartialDate;
  until?: PartialDate;
  note?: string;
  line: number;
  /** True for the single-parent union created by `child c of a`. */
  implicit?: boolean;
}

export interface ChildLink {
  child: string;
  /** Index into Ast.unions after resolution; -1 while unresolved. */
  unionIndex: number;
  relation: ChildRelation;
  order?: number;
  /** Layout follows this link when a child has several parent links. */
  primary?: boolean;
  line: number;
}

export interface Ast {
  version: 1;
  title?: string;
  direction: Direction;
  mode: Mode;
  theme: ThemeName;
  notation: Notation;
  writing: Writing;
  legend: boolean;
  persons: Person[];
  unions: Union[];
  children: ChildLink[];
}

export interface ParseResult {
  ast: Ast | null;
  diagnostics: Diagnostic[];
}

export interface LayoutOptions {
  direction?: Direction;
  mode?: Mode;
  writing?: Writing;
  /** Reserve space for the legend. Default: the AST's legend flag. */
  includeLegend?: boolean;
  nodeWidth?: number;
  nodeHeight?: number;
  /** Gap between neighbouring persons in the same generation. */
  crossGap?: number;
  /** Gap between generations. */
  generationGap?: number;
  padding?: number;
  /** Reserve space for the title. Default: true when the AST has a title. */
  includeTitle?: boolean;
}

export interface LayoutNode {
  person: Person;
  /** Top-left corner. */
  x: number;
  y: number;
  /** Centre. */
  cx: number;
  cy: number;
  width: number;
  height: number;
  generation: number;
}

export interface LayoutEdge {
  kind: "partner" | "child";
  unionIndex: number;
  childId?: string;
  /** Union status for partner edges, child relation for child edges. */
  style: UnionStatus | ChildRelation;
  /** Auxiliary (non-primary) parent link. */
  auxiliary?: boolean;
  points: { x: number; y: number }[];
}

export interface TimelineInfo {
  orientation: "horizontal" | "vertical";
  /** True when time runs right-to-left / bottom-to-top. */
  reversed: boolean;
  minYear: number;
  maxYear: number;
  /** Pixel position of minYear along the time axis. */
  origin: number;
  pxPerYear: number;
  ticks: { year: number; pos: number }[];
  /** Lane area bounds across the time axis. */
  laneStart: number;
  laneEnd: number;
}

export interface Layout {
  width: number;
  height: number;
  direction: Direction;
  title?: string;
  titleHeight: number;
  legendHeight: number;
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  /** Present in timeline mode. */
  timeline?: TimelineInfo;
  diagnostics: Diagnostic[];
}

export interface RenderOptions extends LayoutOptions {
  theme?: ThemeName;
  notation?: Notation;
  legend?: boolean;
  /** Override the title; false hides it. */
  title?: string | false;
  /** Background colour; false for transparent. Default: theme background. */
  background?: string | false;
  fontFamily?: string;
}

export interface RenderResult {
  svg: string | null;
  width: number;
  height: number;
  ast: Ast | null;
  layout: Layout | null;
  diagnostics: Diagnostic[];
}
