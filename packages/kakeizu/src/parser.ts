import type {
  Ast,
  ChildLink,
  ChildRelation,
  Diagnostic,
  Direction,
  Gender,
  Notation,
  ParseResult,
  PersonShape,
  PartialDate,
  Person,
  ThemeName,
  Union,
  UnionStatus,
  Writing,
  Mode,
} from "./types.js";

const RESERVED = new Set([
  "kakeizu",
  "title",
  "direction",
  "theme",
  "notation",
  "writing",
  "legend",
  "mode",
  "person",
  "union",
  "child",
  "of",
  "name",
  "gender",
  "birth",
  "death",
  "note",
  "color",
  "reading",
  "badge",
  "emphasis",
  "shape",
  "generation",
  "status",
  "since",
  "until",
  "relation",
  "primary",
  "order",
]);
const ID_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const DIRECTIONS = ["top-down", "bottom-up", "left-right", "right-left"];
const THEMES = ["default", "monochrome", "warm", "cool"];
const GENDERS = ["male", "female", "other", "unknown"];
const UNION_STATUSES = ["married", "partner", "divorced", "separated", "widowed", "unknown"];
const RELATIONS = ["biological", "adopted", "step", "foster", "unknown"];
const NOTATIONS = ["standard", "japanese", "japanese-dotted"];
const WRITINGS = ["horizontal", "vertical"];
const MODES = ["tree", "timeline"];
const SHAPES = ["box", "square"];

interface Token {
  raw: string;
  column: number;
  endColumn: number;
}

interface Attr {
  key: string;
  /** Unescaped string value, or the bare token. */
  value: string;
  quoted: boolean;
  token: Token;
}

class Collector {
  diagnostics: Diagnostic[] = [];
  error(code: string, message: string, line: number, tok?: Token) {
    this.diagnostics.push({
      severity: "error",
      code,
      message,
      line,
      column: tok?.column ?? 1,
      endColumn: tok?.endColumn ?? 2,
    });
  }
  warn(code: string, message: string, line: number) {
    this.diagnostics.push({
      severity: "warning",
      code,
      message,
      line,
      column: 1,
      endColumn: 2,
    });
  }
  get hasError() {
    return this.diagnostics.some((d) => d.severity === "error");
  }
}

/** Cut a trailing comment, honouring quoted strings and `color=#rrggbb`. */
function stripComment(line: string): string {
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuote) {
      if (ch === "\\") i++;
      else if (ch === '"') inQuote = false;
    } else if (ch === '"') {
      inQuote = true;
    } else if (ch === "#" && line[i - 1] !== "=") {
      return line.slice(0, i);
    }
  }
  return line;
}

function tokenize(line: string, lineNo: number, c: Collector): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;
  while (i < line.length) {
    if (line[i] === " " || line[i] === "\t") {
      i++;
      continue;
    }
    const start = i;
    if (line[i] === "+" || line[i] === ":") {
      i++;
    } else {
      // Bare run, possibly containing one quoted part (key="...").
      while (i < line.length && !" \t+:".includes(line[i])) {
        if (line[i] === '"') {
          i++;
          let closed = false;
          while (i < line.length) {
            if (line[i] === "\\") {
              i += 2;
              continue;
            }
            if (line[i] === '"') {
              closed = true;
              i++;
              break;
            }
            i++;
          }
          if (!closed) {
            c.error("E016", "文字列が閉じられていません", lineNo, {
              raw: line.slice(start),
              column: start + 1,
              endColumn: line.length + 1,
            });
            return null;
          }
        } else {
          i++;
        }
      }
    }
    tokens.push({
      raw: line.slice(start, i),
      column: start + 1,
      endColumn: i + 1,
    });
  }
  return tokens;
}

/** Unescape a quoted token body (including the surrounding quotes). */
function unquote(raw: string, lineNo: number, tok: Token, c: Collector): string | null {
  const body = raw.slice(1, -1);
  let out = "";
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== "\\") {
      out += body[i];
      continue;
    }
    const next = body[++i];
    if (next === '"') out += '"';
    else if (next === "\\") out += "\\";
    else if (next === "n") out += "\n";
    else {
      c.error("E016", `使えないエスケープです: \\${next ?? ""}`, lineNo, tok);
      return null;
    }
  }
  return out;
}

function parseAttributes(
  tokens: Token[],
  allowed: string[],
  lineNo: number,
  c: Collector,
): Map<string, Attr> | null {
  const attrs = new Map<string, Attr>();
  let ok = true;
  for (const tok of tokens) {
    const eq = tok.raw.indexOf("=");
    if (eq <= 0) {
      c.error("E004", `属性は キー=値 の形で書いてください: ${tok.raw}`, lineNo, tok);
      ok = false;
      continue;
    }
    const key = tok.raw.slice(0, eq);
    const rawValue = tok.raw.slice(eq + 1);
    if (!allowed.includes(key)) {
      c.error("E009", `未知の属性です: ${key}`, lineNo, tok);
      ok = false;
      continue;
    }
    if (attrs.has(key)) {
      c.error("E008", `属性が重複しています: ${key}`, lineNo, tok);
      ok = false;
      continue;
    }
    if (rawValue.startsWith('"')) {
      if (!rawValue.endsWith('"') || rawValue.length < 2) {
        c.error("E004", `属性値が不正です: ${tok.raw}`, lineNo, tok);
        ok = false;
        continue;
      }
      const value = unquote(rawValue, lineNo, tok, c);
      if (value === null) {
        ok = false;
        continue;
      }
      attrs.set(key, { key, value, quoted: true, token: tok });
    } else {
      if (rawValue === "" || rawValue.includes('"')) {
        c.error("E004", `属性値が不正です: ${tok.raw}`, lineNo, tok);
        ok = false;
        continue;
      }
      attrs.set(key, { key, value: rawValue, quoted: false, token: tok });
    }
  }
  return ok ? attrs : null;
}

function enumAttr<T extends string>(
  attrs: Map<string, Attr>,
  key: string,
  values: string[],
  fallback: T,
  lineNo: number,
  c: Collector,
): T {
  const attr = attrs.get(key);
  if (!attr) return fallback;
  if (attr.quoted || !values.includes(attr.value)) {
    c.error(
      "E010",
      `${key} は ${values.join(" / ")} のいずれかです: ${attr.value}`,
      lineNo,
      attr.token,
    );
    return fallback;
  }
  return attr.value as T;
}

function stringAttr(
  attrs: Map<string, Attr>,
  key: string,
  lineNo: number,
  c: Collector,
): string | undefined {
  const attr = attrs.get(key);
  if (!attr) return undefined;
  if (!attr.quoted) {
    c.error("E010", `${key} は二重引用符の文字列で書いてください`, lineNo, attr.token);
    return undefined;
  }
  return attr.value;
}

export function parseDate(
  raw: string,
  lineNo: number,
  tok: Token,
  c: Collector,
): PartialDate | undefined {
  if (raw === "unknown") {
    return { year: 0, circa: false, unknown: true, raw };
  }
  const m = /^(~)?(-)?(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(raw);
  if (!m) {
    c.error("E010", `日付は [~][-]]YYYY[-MM[-DD]] の形です（-は紀元前）: ${raw}`, lineNo, tok);
    return undefined;
  }
  const year = Number(m[3]) * (m[2] === "-" ? -1 : 1);
  const month = m[4] === undefined ? undefined : Number(m[4]);
  const day = m[5] === undefined ? undefined : Number(m[5]);
  if (year === 0 || (month !== undefined && (month < 1 || month > 12))) {
    c.error("E010", `日付が不正です: ${raw}`, lineNo, tok);
    return undefined;
  }
  if (day !== undefined) {
    const daysInMonth = new Date(Date.UTC(Math.abs(year), month!, 0)).getUTCDate();
    if (day < 1 || day > daysInMonth) {
      c.error("E010", `日付が不正です: ${raw}`, lineNo, tok);
      return undefined;
    }
  }
  return { year, month, day, circa: m[1] === "~", raw };
}

function dateAttr(
  attrs: Map<string, Attr>,
  key: string,
  lineNo: number,
  c: Collector,
): PartialDate | undefined {
  const attr = attrs.get(key);
  if (!attr) return undefined;
  if (attr.quoted) {
    c.error("E010", `${key} は引用符なしの日付で書いてください`, lineNo, attr.token);
    return undefined;
  }
  return parseDate(attr.value, lineNo, attr.token, c);
}

/** -1 / 0 / 1 when the order is certain at the coarser precision, else null. */
function compareDates(a: PartialDate, b: PartialDate): number | null {
  if (a.unknown || b.unknown) return null;
  if (a.year !== b.year) return a.year < b.year ? -1 : 1;
  if (a.month === undefined || b.month === undefined) return null;
  if (a.month !== b.month) return a.month < b.month ? -1 : 1;
  if (a.day === undefined || b.day === undefined) return null;
  if (a.day !== b.day) return a.day < b.day ? -1 : 1;
  return 0;
}

function checkId(tok: Token, lineNo: number, c: Collector): string | null {
  if (!ID_RE.test(tok.raw) || RESERVED.has(tok.raw)) {
    c.error("E005", `ID が不正です（予約語・使用できない文字）: ${tok.raw}`, lineNo, tok);
    return null;
  }
  return tok.raw;
}

interface PendingChild {
  childId: string;
  /** One ref (union id or single parent) or two person refs. */
  refs: [string] | [string, string];
  relation: ChildRelation;
  order?: number;
  primary?: boolean;
  line: number;
  token: Token;
}

export function parseKakeizu(source: string): ParseResult {
  const c = new Collector();
  const ast: Ast = {
    version: 1,
    direction: "top-down",
    mode: "tree",
    theme: "default",
    notation: "standard",
    writing: "horizontal",
    legend: false,
    persons: [],
    unions: [],
    children: [],
  };
  const ids = new Map<string, number>();
  const pendingChildren: PendingChild[] = [];
  const seenDirectives = new Set<string>();
  let headerSeen = false;

  const lines = source.split(/\r\n|\r|\n/);
  for (let idx = 0; idx < lines.length; idx++) {
    const lineNo = idx + 1;
    const text = stripComment(lines[idx]).trim();
    if (text === "") continue;
    const tokens = tokenize(stripComment(lines[idx]), lineNo, c);
    if (!tokens || tokens.length === 0) continue;
    const head = tokens[0].raw;

    if (!headerSeen) {
      headerSeen = true;
      if (head !== "kakeizu" || tokens.length !== 2) {
        c.error("E001", "先頭行は `kakeizu 1` で始めてください", lineNo, tokens[0]);
        // Keep parsing the rest so the user sees all problems at once.
        if (head === "kakeizu") continue;
      } else if (tokens[1].raw !== "1") {
        c.error("E002", `未対応の仕様バージョンです: ${tokens[1].raw}`, lineNo, tokens[1]);
        continue;
      } else {
        continue;
      }
    } else if (head === "kakeizu") {
      c.error("E001", "ヘッダは先頭に1回だけ書けます", lineNo, tokens[0]);
      continue;
    }

    switch (head) {
      case "title":
      case "direction":
      case "theme":
      case "notation":
      case "writing":
      case "legend":
      case "mode": {
        if (seenDirectives.has(head)) {
          c.error("E011", `${head} が重複しています`, lineNo, tokens[0]);
          break;
        }
        seenDirectives.add(head);
        if (tokens.length !== 2) {
          c.error("E004", `${head} の書き方が不正です`, lineNo, tokens[0]);
          break;
        }
        const tok = tokens[1];
        if (head === "title") {
          if (!tok.raw.startsWith('"')) {
            c.error("E004", "title は二重引用符の文字列で書いてください", lineNo, tok);
          } else {
            const value = unquote(tok.raw, lineNo, tok, c);
            if (value !== null) ast.title = value;
          }
        } else {
          const choices: Record<string, string[]> = {
            direction: DIRECTIONS,
            theme: THEMES,
            notation: NOTATIONS,
            writing: WRITINGS,
            legend: ["show", "hide"],
            mode: MODES,
          };
          const values = choices[head];
          if (!values.includes(tok.raw)) {
            c.error("E010", `${head} は ${values.join(" / ")} のいずれかです`, lineNo, tok);
          } else if (head === "direction") ast.direction = tok.raw as Direction;
          else if (head === "theme") ast.theme = tok.raw as ThemeName;
          else if (head === "notation") ast.notation = tok.raw as Notation;
          else if (head === "writing") ast.writing = tok.raw as Writing;
          else if (head === "mode") ast.mode = tok.raw as Mode;
          else ast.legend = tok.raw === "show";
        }
        break;
      }

      case "person": {
        if (tokens.length < 2) {
          c.error("E004", "person には ID が必要です", lineNo, tokens[0]);
          break;
        }
        const id = checkId(tokens[1], lineNo, c);
        const attrs = parseAttributes(
          tokens.slice(2),
          [
            "name",
            "gender",
            "birth",
            "death",
            "note",
            "color",
            "reading",
            "badge",
            "emphasis",
            "shape",
            "generation",
          ],
          lineNo,
          c,
        );
        if (!id || !attrs) break;
        if (ids.has(id)) {
          c.error("E006", `ID が重複しています: ${id}（${ids.get(id)}行目）`, lineNo, tokens[1]);
          break;
        }
        ids.set(id, lineNo);
        const person: Person = {
          id,
          name: stringAttr(attrs, "name", lineNo, c) ?? id,
          gender: enumAttr<Gender>(attrs, "gender", GENDERS, "unknown", lineNo, c),
          birth: dateAttr(attrs, "birth", lineNo, c),
          death: dateAttr(attrs, "death", lineNo, c),
          note: stringAttr(attrs, "note", lineNo, c),
          reading: stringAttr(attrs, "reading", lineNo, c),
          badge: stringAttr(attrs, "badge", lineNo, c),
          shape: enumAttr<PersonShape>(attrs, "shape", SHAPES, "box", lineNo, c),
          line: lineNo,
        };
        const generation = attrs.get("generation");
        if (generation) {
          if (generation.quoted || !/^\d+$/.test(generation.value)) {
            c.error("E010", "generation は0以上の整数です", lineNo, generation.token);
          } else person.generation = Number(generation.value);
        }
        const emphasis = attrs.get("emphasis");
        if (emphasis) {
          if (emphasis.quoted || !["true", "false"].includes(emphasis.value)) {
            c.error("E010", "emphasis は true / false です", lineNo, emphasis.token);
          } else person.emphasis = emphasis.value === "true";
        }
        const color = attrs.get("color");
        if (color) {
          if (!/^#[0-9a-fA-F]{6}$/.test(color.value) || color.quoted) {
            c.error("E010", `color は #rrggbb の形です: ${color.value}`, lineNo, color.token);
          } else person.color = color.value.toLowerCase();
        }
        if (person.birth && person.death && compareDates(person.death, person.birth) === -1) {
          c.error("E015", `death が birth より前です: ${id}`, lineNo, tokens[1]);
        }
        ast.persons.push(person);
        break;
      }

      case "union": {
        let pos = 1;
        let unionId: string | null = null;
        if (tokens[2]?.raw === ":") {
          unionId = checkId(tokens[1], lineNo, c);
          pos = 3;
        }
        const a = tokens[pos];
        const plus = tokens[pos + 1];
        const b = tokens[pos + 2];
        if (!a || plus?.raw !== "+" || !b) {
          c.error("E004", "union は `union [id:] a + b` の形で書いてください", lineNo, tokens[0]);
          break;
        }
        const idA = checkId(a, lineNo, c);
        const idB = checkId(b, lineNo, c);
        const attrs = parseAttributes(
          tokens.slice(pos + 3),
          ["status", "since", "until", "note"],
          lineNo,
          c,
        );
        if (!idA || !idB || !attrs || (tokens[2]?.raw === ":" && !unionId)) break;
        if (idA === idB) {
          c.error("E012", `自分自身との union は書けません: ${idA}`, lineNo, b);
          break;
        }
        if (unionId) {
          if (ids.has(unionId)) {
            c.error(
              "E006",
              `ID が重複しています: ${unionId}（${ids.get(unionId)}行目）`,
              lineNo,
              tokens[1],
            );
            break;
          }
          ids.set(unionId, lineNo);
        }
        const union: Union = {
          id: unionId,
          partners: [idA, idB],
          status: enumAttr<UnionStatus>(attrs, "status", UNION_STATUSES, "married", lineNo, c),
          since: dateAttr(attrs, "since", lineNo, c),
          until: dateAttr(attrs, "until", lineNo, c),
          note: stringAttr(attrs, "note", lineNo, c),
          line: lineNo,
        };
        if (union.since && union.until && compareDates(union.until, union.since) === -1) {
          c.error("E015", "until が since より前です", lineNo, tokens[0]);
        }
        ast.unions.push(union);
        break;
      }

      case "child": {
        const childTok = tokens[1];
        const ofTok = tokens[2];
        const refA = tokens[3];
        if (!childTok || ofTok?.raw !== "of" || !refA) {
          c.error("E004", "child は `child c of a [+ b]` の形で書いてください", lineNo, tokens[0]);
          break;
        }
        const childId = checkId(childTok, lineNo, c);
        const idA = checkId(refA, lineNo, c);
        let refs: PendingChild["refs"] | null = idA ? [idA] : null;
        let attrStart = 4;
        if (tokens[4]?.raw === "+") {
          const idB = tokens[5] ? checkId(tokens[5], lineNo, c) : null;
          if (!idA || !idB) {
            c.error("E004", "`+` の後には人物 ID が必要です", lineNo, tokens[4]);
            break;
          }
          refs = [idA, idB];
          attrStart = 6;
        }
        const attrs = parseAttributes(
          tokens.slice(attrStart),
          ["relation", "order", "primary"],
          lineNo,
          c,
        );
        if (!childId || !refs || !attrs) break;
        let order: number | undefined;
        const orderAttr = attrs.get("order");
        if (orderAttr) {
          if (orderAttr.quoted || !/^[1-9]\d*$/.test(orderAttr.value)) {
            c.error("E010", `order は正の整数です: ${orderAttr.value}`, lineNo, orderAttr.token);
          } else order = Number(orderAttr.value);
        }
        let primary: boolean | undefined;
        const primaryAttr = attrs.get("primary");
        if (primaryAttr) {
          if (primaryAttr.quoted || !["true", "false"].includes(primaryAttr.value)) {
            c.error(
              "E010",
              `primary は true か false です: ${primaryAttr.value}`,
              lineNo,
              primaryAttr.token,
            );
          } else primary = primaryAttr.value === "true";
        }
        pendingChildren.push({
          childId,
          refs,
          relation: enumAttr<ChildRelation>(attrs, "relation", RELATIONS, "biological", lineNo, c),
          order,
          primary,
          line: lineNo,
          token: childTok,
        });
        break;
      }

      default:
        c.error("E003", `未知の文です: ${head}`, lineNo, tokens[0]);
    }
  }

  if (!headerSeen) {
    c.error("E001", "先頭行は `kakeizu 1` で始めてください", 1);
  }
  if (ast.persons.length === 0 && !c.hasError) {
    c.error("E018", "人物が1人もいません", 1);
  }

  resolveReferences(ast, pendingChildren, c);
  checkSemantics(ast, c);

  return { ast: c.hasError ? null : ast, diagnostics: c.diagnostics };
}

function resolveReferences(ast: Ast, pending: PendingChild[], c: Collector): void {
  const personIds = new Set(ast.persons.map((p) => p.id));
  const unionById = new Map<string, number>();
  ast.unions.forEach((u, i) => {
    if (u.id) unionById.set(u.id, i);
    for (const partner of u.partners) {
      if (!personIds.has(partner)) {
        c.error("E007", `未知の人物 ID です: ${partner}`, u.line);
      }
    }
  });

  const seenLinks = new Set<string>();
  for (const p of pending) {
    if (!personIds.has(p.childId)) {
      c.error("E007", `未知の人物 ID です: ${p.childId}`, p.line, p.token);
      continue;
    }
    let unionIndex = -1;
    if (p.refs.length === 2) {
      const [a, b] = p.refs;
      for (const ref of p.refs) {
        if (!personIds.has(ref)) {
          c.error("E007", `未知の人物 ID です: ${ref}`, p.line, p.token);
        }
      }
      const matches = ast.unions
        .map((u, i) => ({ u, i }))
        .filter(
          ({ u }) =>
            u.partners.length === 2 &&
            ((u.partners[0] === a && u.partners[1] === b) ||
              (u.partners[0] === b && u.partners[1] === a)),
        );
      if (matches.length === 0) {
        c.error(
          "E007",
          `${a} + ${b} の union が宣言されていません（先に union を書いてください）`,
          p.line,
          p.token,
        );
        continue;
      }
      if (matches.length > 1) {
        c.error(
          "E007",
          `${a} + ${b} の union が複数あります。union に ID を付けて参照してください`,
          p.line,
          p.token,
        );
        continue;
      }
      unionIndex = matches[0].i;
    } else {
      const ref = p.refs[0];
      if (unionById.has(ref)) {
        unionIndex = unionById.get(ref)!;
      } else if (personIds.has(ref)) {
        // Single parent: reuse or create the implicit union.
        unionIndex = ast.unions.findIndex((u) => u.implicit && u.partners[0] === ref);
        if (unionIndex < 0) {
          ast.unions.push({
            id: null,
            partners: [ref],
            status: "unknown",
            line: p.line,
            implicit: true,
          });
          unionIndex = ast.unions.length - 1;
        }
      } else {
        c.error("E007", `未知の ID です: ${ref}`, p.line, p.token);
        continue;
      }
    }
    const key = `${p.childId}@${unionIndex}`;
    if (seenLinks.has(key)) {
      c.error("E017", `同じ union への child が重複しています: ${p.childId}`, p.line, p.token);
      continue;
    }
    seenLinks.add(key);
    const link: ChildLink = {
      child: p.childId,
      unionIndex,
      relation: p.relation,
      order: p.order,
      primary: p.primary,
      line: p.line,
    };
    ast.children.push(link);
  }
}

function checkSemantics(ast: Ast, c: Collector): void {
  const personById = new Map(ast.persons.map((p) => [p.id, p]));

  // Ancestor cycle: follow child -> parents edges.
  const parentsOf = new Map<string, string[]>();
  for (const link of ast.children) {
    const union = ast.unions[link.unionIndex];
    if (!union) continue;
    parentsOf.set(link.child, [...(parentsOf.get(link.child) ?? []), ...union.partners]);
  }
  const state = new Map<string, "visiting" | "done">();
  const visit = (id: string, trail: string[]): boolean => {
    if (state.get(id) === "done") return false;
    if (state.get(id) === "visiting") {
      const person = personById.get(id);
      c.error("E013", `祖先循環があります: ${[...trail, id].join(" → ")}`, person?.line ?? 1);
      return true;
    }
    state.set(id, "visiting");
    for (const parent of parentsOf.get(id) ?? []) {
      if (visit(parent, [...trail, id])) return true;
    }
    state.set(id, "done");
    return false;
  };
  for (const person of ast.persons) {
    if (visit(person.id, [])) break;
  }

  // Multiple parent links / implausible parent age.
  const linksByChild = new Map<string, ChildLink[]>();
  for (const link of ast.children) {
    linksByChild.set(link.child, [...(linksByChild.get(link.child) ?? []), link]);
  }
  for (const [childId, links] of linksByChild) {
    if (links.length > 1 && !links.some((l) => l.primary)) {
      c.warn(
        "W004",
        `${childId} には複数の親リンクがあります。主たる親（最初の biological、なければ最初のリンク）で配置します`,
        links[1].line,
      );
    }
    const child = personById.get(childId);
    if (!child?.birth || child.birth.unknown) continue;
    for (const link of links) {
      if (link.relation !== "biological") continue;
      const union = ast.unions[link.unionIndex];
      for (const partnerId of union?.partners ?? []) {
        const parent = personById.get(partnerId);
        if (!parent?.birth || parent.birth.unknown) continue;
        const age = child.birth.year - parent.birth.year;
        if (age < 12 || age > 80) {
          c.warn(
            "W002",
            `${partnerId} が ${childId} の出生時に ${age} 歳という計算になります`,
            link.line,
          );
        }
      }
    }
  }
}
