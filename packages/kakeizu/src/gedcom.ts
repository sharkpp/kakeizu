/**
 * GEDCOM (5.5.1 / 7.0) import, diagram scope.
 *
 * Converts the parts of a GEDCOM file that a family-tree diagram needs
 * (persons, names, sex, birth/death dates, unions, marriage/divorce dates,
 * children and their pedigree relation) into kakeizu source text.
 * Everything else (sources, media, notes, other events/attributes,
 * associations, extensions, ...) is counted in the conversion report
 * instead of being silently dropped. See docs/gedcom.md for the full
 * lossless-conversion analysis; this importer is intentionally the
 * "diagram scope" subset.
 */

export interface GedcomDropped {
  /** Japanese label of what was dropped or approximated. */
  label: string;
  count: number;
}

export interface GedcomImportReport {
  /** GEDCOM version from HEAD.GEDC.VERS, if present. */
  version: string | null;
  persons: number;
  unions: number;
  children: number;
  /** Information that could not be represented in the diagram notation. */
  dropped: GedcomDropped[];
  /** Notes about approximations made during conversion. */
  warnings: string[];
}

export interface GedcomImportResult {
  /** kakeizu source text (spec v1). */
  source: string;
  report: GedcomImportReport;
}

interface GedNode {
  level: number;
  xref: string | null;
  tag: string;
  value: string;
  children: GedNode[];
}

const RESERVED = new Set([
  "kakeizu",
  "title",
  "direction",
  "theme",
  "notation",
  "writing",
  "legend",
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
  "status",
  "since",
  "until",
  "relation",
  "order",
  "primary",
  "generation",
]);

const MONTHS: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
};

/** Event/attribute tags that are not part of the diagram scope. */
const OTHER_FACT_TAGS = new Set([
  // individual events
  "ADOP",
  "BAPM",
  "BARM",
  "BASM",
  "BLES",
  "BURI",
  "CENS",
  "CHR",
  "CHRA",
  "CONF",
  "CREM",
  "EMIG",
  "FCOM",
  "GRAD",
  "IMMI",
  "NATU",
  "ORDN",
  "PROB",
  "RETI",
  "WILL",
  "EVEN",
  "NO",
  // individual attributes
  "CAST",
  "DSCR",
  "EDUC",
  "IDNO",
  "NATI",
  "NCHI",
  "OCCU",
  "PROP",
  "RELI",
  "RESI",
  "SSN",
  "TITL",
  "FACT",
  // family events/attributes other than MARR/DIV/ENGA/ANUL
  "DIVF",
  "MARB",
  "MARC",
  "MARL",
  "MARS",
  // LDS ordinances
  "BAPL",
  "CONL",
  "ENDL",
  "INIL",
  "SLGC",
  "SLGS",
  "WAC",
]);

function parseGedcom(text: string): GedNode[] {
  const roots: GedNode[] = [];
  const stack: GedNode[] = [];
  for (const rawLine of text.split(/\r\n|\r|\n/)) {
    const line = rawLine.replace(/^\uFEFF/, "");
    const m = /^(\d+)\s+(?:@([^@]+)@\s+)?([A-Za-z0-9_]+)(?:\s(.*))?$/.exec(line);
    if (!m) continue;
    const node: GedNode = {
      level: Number(m[1]),
      xref: m[2] ?? null,
      tag: m[3]!.toUpperCase(),
      value: (m[4] ?? "").trim(),
      children: [],
    };
    // CONC/CONT continue the parent value (GEDCOM 5.5.1).
    if ((node.tag === "CONC" || node.tag === "CONT") && stack.length > 0) {
      const parent = stack[stack.length - 1]!;
      parent.value += (node.tag === "CONT" ? "\n" : "") + node.value;
      continue;
    }
    while (stack.length > 0 && stack[stack.length - 1]!.level >= node.level) {
      stack.pop();
    }
    if (stack.length === 0) roots.push(node);
    else stack[stack.length - 1]!.children.push(node);
    stack.push(node);
  }
  return roots;
}

function child(node: GedNode, tag: string): GedNode | undefined {
  return node.children.find((c) => c.tag === tag);
}

function children(node: GedNode, tag: string): GedNode[] {
  return node.children.filter((c) => c.tag === tag);
}

function xrefOf(value: string): string | null {
  const m = /^@([^@]+)@$/.exec(value.trim());
  return m ? m[1]! : null;
}

function quote(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
}

interface DateResult {
  /** kakeizu date token, or null when not representable. */
  token: string | null;
  approximated: boolean;
  dropped: boolean;
}

/** Convert a GEDCOM DATE value to a kakeizu date token. */
function convertDate(value: string): DateResult {
  let v = value.trim().toUpperCase();
  if (!v) return { token: null, approximated: false, dropped: false };
  // 5.5.1 calendar escapes like @#DGREGORIAN@ / @#DJULIAN@
  const calEscape = /^@#D([A-Z_]+)@\s*/.exec(v);
  if (calEscape) {
    if (calEscape[1] !== "GREGORIAN") {
      return { token: null, approximated: false, dropped: true };
    }
    v = v.slice(calEscape[0].length);
  }
  let approximated = false;
  // Range / period: keep the first date as an approximation.
  const range = /^(?:BET|FROM)\s+(.+?)\s+(?:AND|TO)\s+.+$/.exec(v);
  if (range) {
    v = range[1]!;
    approximated = true;
  } else if (/^(?:TO)\s+/.test(v)) {
    v = v.replace(/^TO\s+/, "");
    approximated = true;
  }
  const prefix = /^(ABT|CAL|EST|BEF|AFT)\s+/.exec(v);
  if (prefix) {
    approximated = true;
    v = v.slice(prefix[0].length);
  }
  // Calendar name (7.0): GREGORIAN is the default.
  const cal = /^(GREGORIAN|JULIAN|FRENCH_R|HEBREW)\s+/.exec(v);
  if (cal) {
    if (cal[1] !== "GREGORIAN") {
      return { token: null, approximated: false, dropped: true };
    }
    v = v.slice(cal[0].length);
  }
  if (/\b(BCE|B\.C\.)\b/.test(v)) {
    return { token: null, approximated: false, dropped: true };
  }
  // Dual year like 1731/32: keep the first year.
  v = v.replace(/(\d{3,4})\/\d{1,4}/, "$1");
  const parts = v.split(/\s+/).filter(Boolean);
  let day: number | null = null;
  let month: number | null = null;
  let year: number | null = null;
  for (const part of parts) {
    if (MONTHS[part]) month = MONTHS[part]!;
    else if (
      /^\d{1,2}$/.test(part) &&
      day === null &&
      year === null &&
      parts.length > 1 &&
      month === null
    ) {
      day = Number(part);
    } else if (/^\d{1,4}$/.test(part)) year = Number(part);
    else if (/^\d{1,2}$/.test(part) && day === null) day = Number(part);
  }
  if (year === null || year < 1 || year > 9999) {
    return { token: null, approximated: false, dropped: true };
  }
  const yyyy = String(year).padStart(4, "0");
  let token = yyyy;
  if (month !== null) {
    token += `-${String(month).padStart(2, "0")}`;
    if (day !== null && day >= 1 && day <= 31) {
      token += `-${String(day).padStart(2, "0")}`;
    }
  }
  return { token: approximated ? `~${token}` : token, approximated, dropped: false };
}

/** Strip GEDCOM surname slashes and collapse whitespace. */
function cleanName(value: string): string {
  return value.replace(/\//g, "").replace(/\s+/g, " ").trim();
}

export function importGedcom(text: string): GedcomImportResult {
  const roots = parseGedcom(text);
  const dropped = new Map<string, number>();
  const warnings: string[] = [];
  const drop = (label: string, n = 1) => dropped.set(label, (dropped.get(label) ?? 0) + n);

  let version: string | null = null;
  const head = roots.find((r) => r.tag === "HEAD");
  if (head) {
    const gedc = child(head, "GEDC");
    version = gedc ? (child(gedc, "VERS")?.value ?? null) : null;
    const char = child(head, "CHAR")?.value.toUpperCase();
    if (char && char !== "UTF-8" && char !== "UTF8" && char !== "UNICODE") {
      warnings.push(
        `文字コード ${char} のファイルです。UTF-8 として読んでいるため文字化けしている可能性があります`,
      );
    }
    if (child(head, "SCHMA")) drop("拡張タグ宣言（SCHMA）");
  }

  const indis = roots.filter((r) => r.tag === "INDI");
  const fams = roots.filter((r) => r.tag === "FAM");
  for (const r of roots) {
    if (r.tag === "SOUR") drop("出典レコード（SOUR）");
    else if (r.tag === "REPO") drop("所蔵機関レコード（REPO）");
    else if (r.tag === "OBJE") drop("メディアレコード（OBJE）");
    else if (r.tag === "SNOTE" || (r.tag === "NOTE" && r.xref)) {
      drop("共有ノートレコード");
    } else if (r.tag === "SUBM") drop("提出者レコード（SUBM）");
    else if (r.tag === "SUBN") drop("提出記録（SUBN）");
    else if (r.tag !== "HEAD" && r.tag !== "TRLR" && r.tag !== "INDI" && r.tag !== "FAM") {
      drop(`その他のレコード（${r.tag}）`);
    }
  }

  // Map GEDCOM xrefs to kakeizu ids.
  const usedIds = new Set<string>();
  const idOf = new Map<string, string>();
  const makeId = (xref: string | null, fallback: string): string => {
    let base = (xref ?? fallback).replace(/[^A-Za-z0-9_-]/g, "_");
    if (!/^[A-Za-z_]/.test(base)) base = `x${base}`;
    if (RESERVED.has(base)) base = `${base}_id`;
    let id = base;
    let n = 2;
    while (usedIds.has(id)) id = `${base}_${n++}`;
    usedIds.add(id);
    return id;
  };
  indis.forEach((node, i) => {
    idOf.set(node.xref ?? `__indi${i}`, makeId(node.xref, `person${i + 1}`));
  });
  const famIdOf = new Map<string, string>();
  fams.forEach((node, i) => {
    famIdOf.set(node.xref ?? `__fam${i}`, makeId(node.xref, `family${i + 1}`));
  });

  const countCommonDrops = (node: GedNode) => {
    for (const c of node.children) {
      if (c.tag === "SOUR") drop("出典引用（SOUR）");
      else if (c.tag === "OBJE") drop("メディア添付（OBJE）");
      else if (c.tag === "NOTE" || c.tag === "SNOTE") drop("ノート");
      else if (c.tag === "ASSO") drop("関連人物（ASSO）");
      else if (
        c.tag === "EXID" ||
        c.tag === "UID" ||
        c.tag === "AFN" ||
        c.tag === "RFN" ||
        c.tag === "RIN"
      )
        drop("外部ID");
      else if (c.tag === "RESN") drop("公開制限（RESN）");
      else if (c.tag === "CREA" || c.tag === "CHAN") drop("作成・変更日時");
      else if (c.tag.startsWith("_")) drop(`拡張タグ（${c.tag}）`);
    }
  };

  const eventDate = (node: GedNode | undefined, label: string): string | null => {
    if (!node) return null;
    if (child(node, "PLAC")) drop(`${label}の場所`);
    if (child(node, "TIME")) drop(`${label}の時刻`);
    if (child(node, "PHRASE")) drop(`${label}の日付原文表記`);
    countCommonDrops(node);
    const dateNode = child(node, "DATE");
    if (!dateNode) return null;
    const r = convertDate(dateNode.value);
    if (r.dropped) drop(`${label}の日付（暦・紀元前など表せない形式）`);
    else if (r.approximated) drop(`${label}の日付の詳細（頃・以前・以後・範囲を近似）`);
    return r.token;
  };

  // Persons
  const personLines: string[] = [];
  // child pedigree relation per (person xref, family xref)
  const pediOf = new Map<string, string>();
  for (const node of indis) {
    const id = idOf.get(node.xref ?? "") ?? idOf.get(`__indi${indis.indexOf(node)}`)!;
    const attrs: string[] = [];
    const names = children(node, "NAME");
    if (names.length > 0) {
      const name = cleanName(names[0]!.value);
      if (name) attrs.push(`name=${quote(name)}`);
      if (names.length > 1) drop("追加の名前（旧姓・別名など）", names.length - 1);
      // Reading: TRAN with a kana language, or 5.5.1 FONE.
      let reading: string | null = null;
      for (const tran of children(names[0]!, "TRAN")) {
        const lang = child(tran, "LANG")?.value ?? "";
        if (/hrkt|kana/i.test(lang)) reading = cleanName(tran.value);
        else drop("名前の翻字（ふりがな以外）");
      }
      const fone = child(names[0]!, "FONE");
      if (fone && !reading) reading = cleanName(fone.value);
      if (child(names[0]!, "ROMN")) drop("名前のローマ字表記（ROMN）");
      if (reading) attrs.push(`reading=${quote(reading)}`);
      const parts = ["NPFX", "GIVN", "NICK", "SPFX", "SURN", "NSFX"].filter((t) =>
        child(names[0]!, t),
      );
      if (parts.length > 0) drop("名前の部分（姓・名・愛称などの内訳）");
      if (child(names[0]!, "TYPE")) drop("名前の種別（TYPE）");
    }
    const sex = child(node, "SEX")?.value.toUpperCase();
    if (sex === "M") attrs.push("gender=male");
    else if (sex === "F") attrs.push("gender=female");
    else if (sex === "X") attrs.push("gender=other");
    else if (sex && sex !== "U") drop(`性別の値（${sex}）`);
    const birth = eventDate(child(node, "BIRT"), "出生");
    if (birth) attrs.push(`birth=${birth}`);
    const deathNode = child(node, "DEAT");
    const death = eventDate(deathNode, "死亡");
    if (death) attrs.push(`death=${death}`);
    else if (deathNode && !child(deathNode, "DATE")) {
      // Death known but undated: keep as explicit unknown.
      attrs.push("death=unknown");
    }
    if (deathNode && child(deathNode, "CAUS")) drop("死因（CAUS）");
    for (const c of node.children) {
      if (OTHER_FACT_TAGS.has(c.tag)) drop(`その他のイベント・属性（${c.tag}）`);
      else if (c.tag === "ALIA") drop("別名（ALIA）");
      else if (c.tag === "SUBM") drop("提出者への参照（SUBM）");
    }
    countCommonDrops(node);
    for (const famc of children(node, "FAMC")) {
      const famXref = xrefOf(famc.value);
      const pedi = child(famc, "PEDI")?.value.toUpperCase();
      if (famXref && pedi) pediOf.set(`${node.xref}|${famXref}`, pedi);
      if (child(famc, "STAT")) drop("親子リンクのステータス（異議・否定）");
    }
    personLines.push(`person ${id}${attrs.length ? " " + attrs.join(" ") : ""}`);
  }

  // Families
  const unionLines: string[] = [];
  const childLines: string[] = [];
  let unionCount = 0;
  let childCount = 0;
  for (const fam of fams) {
    const famId = famIdOf.get(fam.xref ?? "") ?? famIdOf.get(`__fam${fams.indexOf(fam)}`)!;
    const partnerXrefs = ["HUSB", "WIFE"]
      .map((t) => child(fam, t))
      .filter((n): n is GedNode => !!n)
      .map((n) => xrefOf(n.value))
      .filter((x): x is string => !!x && idOf.has(x));
    const childXrefs = children(fam, "CHIL")
      .map((n) => xrefOf(n.value))
      .filter((x): x is string => !!x && idOf.has(x));

    const marr = child(fam, "MARR");
    const div = child(fam, "DIV");
    const enga = child(fam, "ENGA");
    const anul = child(fam, "ANUL");
    const since = eventDate(marr ?? enga, marr ? "婚姻" : "婚約");
    const until = eventDate(div, "離婚");
    if (anul) drop("婚姻取消（ANUL）");
    for (const c of fam.children) {
      if (OTHER_FACT_TAGS.has(c.tag)) drop(`家族のその他のイベント・属性（${c.tag}）`);
    }
    countCommonDrops(fam);

    let status: string;
    if (div) status = "divorced";
    else if (marr) status = "married";
    else if (enga) status = "partner";
    else {
      status = "partner";
      if (partnerXrefs.length === 2) {
        warnings.push(
          "婚姻イベントのない家族は事実婚（status=partner）として取り込みました（未記録の可能性もあります）",
        );
      }
    }

    if (partnerXrefs.length === 2) {
      const attrs = [`status=${status}`];
      if (since) attrs.push(`since=${since}`);
      if (until) attrs.push(`until=${until}`);
      unionLines.push(
        `union ${famId}: ${idOf.get(partnerXrefs[0]!)} + ${idOf.get(partnerXrefs[1]!)} ${attrs.join(" ")}`,
      );
      unionCount++;
    } else if (partnerXrefs.length === 0 && childXrefs.length > 0) {
      drop("親のいない家族の親子リンク", childXrefs.length);
      continue;
    }
    childXrefs.forEach((cx, i) => {
      const pedi = pediOf.get(`${cx}|${fam.xref}`);
      let relation = "biological";
      if (pedi === "ADOPTED") relation = "adopted";
      else if (pedi === "FOSTER") relation = "foster";
      else if (pedi && pedi !== "BIRTH") {
        relation = "unknown";
        drop(`親子関係の種別（PEDI ${pedi}）`);
      }
      const attrs: string[] = [];
      if (relation !== "biological") attrs.push(`relation=${relation}`);
      if (childXrefs.length > 1) attrs.push(`order=${i + 1}`);
      const target = partnerXrefs.length === 2 ? famId : idOf.get(partnerXrefs[0]!)!;
      childLines.push(
        `child ${idOf.get(cx)} of ${target}${attrs.length ? " " + attrs.join(" ") : ""}`,
      );
      childCount++;
    });
  }

  const title = head ? child(head, "NOTE")?.value : undefined;
  const lines = ["kakeizu 1"];
  if (title) lines.push(`title ${quote(cleanName(title).slice(0, 60))}`);
  lines.push("", ...personLines);
  if (unionLines.length) lines.push("", ...unionLines);
  if (childLines.length) lines.push("", ...childLines);
  lines.push("");

  return {
    source: lines.join("\n"),
    report: {
      version,
      persons: indis.length,
      unions: unionCount,
      children: childCount,
      dropped: [...dropped.entries()]
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count),
      warnings: [...new Set(warnings)],
    },
  };
}
