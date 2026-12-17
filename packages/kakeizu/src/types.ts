export const SPEC_VERSION = 1;

export type Direction = "top-down" | "bottom-up" | "left-right" | "right-left";
export type ThemeName = "default" | "monochrome" | "warm" | "cool";
export type Gender = "male" | "female" | "other" | "unknown";
export type UnionStatus = "married" | "partner" | "divorced" | "separated" | "widowed" | "unknown";
export type ChildRelation = "biological" | "adopted" | "step" | "foster" | "unknown";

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
  line: number;
}

export interface Ast {
  version: 1;
  title?: string;
  direction: Direction;
  theme: ThemeName;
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

export interface Layout {
  width: number;
  height: number;
  direction: Direction;
  title?: string;
  titleHeight: number;
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  diagnostics: Diagnostic[];
}

export interface RenderOptions extends LayoutOptions {
  theme?: ThemeName;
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
