import { describe, expect, it } from "vite-plus/test";
import { importGedcom, layoutKakeizu, parseKakeizu, renderKakeizu } from "../src/index.js";

const SAMPLE = `kakeizu 1
title "山田家"
person taro name="山田 太郎" gender=male birth=1950-04-01 death=2020-01-02
person hanako name="山田 花子" gender=female birth=1952
person ichiro name="山田 一郎" gender=male birth=1978
person jiro name="山田 次郎" gender=male birth=1981
person yuki name="山田 雪" gender=female birth=1980
person sora name="山田 空" gender=other birth=2005
union taro + hanako status=married since=1975
union ichiro + yuki status=married since=2003
child ichiro of taro + hanako order=1
child jiro of taro + hanako order=2
child sora of ichiro + yuki
`;

const codes = (source: string) => parseKakeizu(source).diagnostics.map((d) => d.code);

describe("parser", () => {
  it("parses the sample", () => {
    const { ast, diagnostics } = parseKakeizu(SAMPLE);
    expect(diagnostics).toEqual([]);
    expect(ast?.persons).toHaveLength(6);
    expect(ast?.unions).toHaveLength(2);
    expect(ast?.children).toHaveLength(3);
    expect(ast?.title).toBe("山田家");
  });

  it("requires the header", () => {
    expect(codes('person a name="A"')).toContain("E001");
    expect(codes("kakeizu 2\nperson a")).toContain("E002");
    expect(codes("")).toContain("E001");
  });

  it("rejects unknown statements, attributes and enum values", () => {
    expect(codes("kakeizu 1\nperson a\nfoo bar")).toContain("E003");
    expect(codes('kakeizu 1\nperson a nickname="x"')).toContain("E009");
    expect(codes("kakeizu 1\nperson a gender=robot")).toContain("E010");
    expect(codes('kakeizu 1\nperson a name="A" name="B"')).toContain("E008");
  });

  it("rejects duplicate ids across persons and unions", () => {
    expect(codes("kakeizu 1\nperson a\nperson a")).toContain("E006");
    expect(codes("kakeizu 1\nperson a\nperson b\nunion a: a + b")).toContain("E006");
  });

  it("rejects reserved and malformed ids", () => {
    expect(codes("kakeizu 1\nperson union")).toContain("E005");
    expect(codes("kakeizu 1\nperson 9lives")).toContain("E005");
  });

  it("validates dates strictly", () => {
    expect(codes("kakeizu 1\nperson a birth=2021-02-29")).toContain("E010");
    expect(codes("kakeizu 1\nperson a birth=1950/04/01")).toContain("E010");
    expect(codes("kakeizu 1\nperson a birth=~1950")).toEqual([]);
    expect(codes("kakeizu 1\nperson a birth=unknown")).toEqual([]);
    expect(codes("kakeizu 1\nperson a birth=1950 death=1949")).toContain("E015");
    // Coarse precision: order uncertain, not an error.
    expect(codes("kakeizu 1\nperson a birth=1950-06 death=1950")).toEqual([]);
  });

  it("handles comments and colour values", () => {
    const { ast, diagnostics } = parseKakeizu(
      'kakeizu 1\n# comment\nperson a name="A # B" color=#AABBCC # trailing\n',
    );
    expect(diagnostics).toEqual([]);
    expect(ast?.persons[0].name).toBe("A # B");
    expect(ast?.persons[0].color).toBe("#aabbcc");
  });

  it("rejects bad string escapes and unterminated strings", () => {
    expect(codes('kakeizu 1\nperson a name="A\\tB"')).toContain("E016");
    expect(codes('kakeizu 1\nperson a name="AB')).toContain("E016");
  });

  it("resolves union ids, implicit single parents and ambiguity", () => {
    const ok = parseKakeizu(`kakeizu 1
person a
person b
person c
person d
union u1: a + b status=divorced
union u2: a + b status=married
child c of u1
child d of a
`);
    expect(ok.diagnostics).toEqual([]);
    expect(ok.ast?.unions).toHaveLength(3); // + implicit single-parent union

    const ambiguous = codes(`kakeizu 1
person a
person b
person c
union u1: a + b status=divorced
union u2: a + b status=married
child c of a + b
`);
    expect(ambiguous).toContain("E007");

    const undeclared = codes("kakeizu 1\nperson a\nperson b\nperson c\nchild c of a + b");
    expect(undeclared).toContain("E007");
  });

  it("detects self union, ancestor cycles and duplicate child links", () => {
    expect(codes("kakeizu 1\nperson a\nunion a + a")).toContain("E012");
    expect(
      codes(`kakeizu 1
person a
person b
child a of b
child b of a
`),
    ).toContain("E013");
    expect(
      codes(`kakeizu 1
person a
person b
person c
union a + b
child c of a + b
child c of a + b
`),
    ).toContain("E017");
  });

  it("warns about multiple parents and implausible ages", () => {
    const { diagnostics } = parseKakeizu(`kakeizu 1
person a birth=2000
person b birth=1960
person c birth=1962
person kid birth=2010
union b + c
child kid of b + c relation=adopted
child kid of a
`);
    expect(diagnostics.map((d) => d.code)).toContain("W004");
    expect(diagnostics.map((d) => d.code)).toContain("W002");
    expect(diagnostics.every((d) => d.severity === "warning")).toBe(true);
  });

  it("collects multiple diagnostics with positions", () => {
    const { diagnostics } = parseKakeizu(
      "kakeizu 1\nperson a gender=robot\nperson b birth=2021-13-01\n",
    );
    expect(diagnostics.length).toBeGreaterThanOrEqual(2);
    expect(diagnostics[0].line).toBe(2);
    expect(diagnostics[0].column).toBeGreaterThan(1);
  });
});

describe("layout", () => {
  it("assigns generations and keeps partners adjacent", () => {
    const { ast } = parseKakeizu(SAMPLE);
    const layout = layoutKakeizu(ast!);
    const node = (id: string) => layout.nodes.find((n) => n.person.id === id)!;
    expect(node("taro").generation).toBe(0);
    expect(node("ichiro").generation).toBe(1);
    expect(node("sora").generation).toBe(2);
    expect(node("taro").cy).toBe(node("hanako").cy);
    expect(Math.abs(node("taro").cx - node("hanako").cx)).toBeLessThan(220);
    // Siblings in order, parents centred over them.
    expect(node("ichiro").cx).toBeLessThan(node("jiro").cx);
    const parentCentre = (node("taro").cx + node("hanako").cx) / 2;
    const childCentre = (node("ichiro").cx + node("jiro").cx) / 2;
    expect(Math.abs(parentCentre - childCentre)).toBeLessThan(120);
  });

  it("never overlaps nodes in the same generation", () => {
    const { ast } = parseKakeizu(SAMPLE);
    const layout = layoutKakeizu(ast!);
    for (const a of layout.nodes) {
      for (const b of layout.nodes) {
        if (a === b || a.generation !== b.generation) continue;
        const overlap = Math.abs(a.cx - b.cx) < a.width && Math.abs(a.cy - b.cy) < a.height;
        expect(overlap).toBe(false);
      }
    }
  });

  it("packs disconnected families side by side", () => {
    const { ast } = parseKakeizu(`kakeizu 1
person a
person b
person c
person d
union a + b
union c + d
`);
    const layout = layoutKakeizu(ast!);
    const node = (id: string) => layout.nodes.find((n) => n.person.id === id)!;
    expect(node("c").cx).toBeGreaterThan(node("b").cx);
    expect(layout.width).toBeGreaterThan(700);
  });

  it("supports left-right direction", () => {
    const { ast } = parseKakeizu(
      SAMPLE.replace('title "山田家"', 'title "山田家"\ndirection left-right'),
    );
    const layout = layoutKakeizu(ast!);
    const node = (id: string) => layout.nodes.find((n) => n.person.id === id)!;
    expect(node("sora").cx).toBeGreaterThan(node("taro").cx);
    expect(layout.width).toBeGreaterThan(layout.height);
  });

  it("handles remarriage (one person, two unions)", () => {
    const { ast, diagnostics } = parseKakeizu(`kakeizu 1
person a
person b
person c
person k1
person k2
union u1: a + b status=divorced
union u2: a + c status=married
child k1 of u1
child k2 of u2
`);
    expect(diagnostics).toEqual([]);
    const layout = layoutKakeizu(ast!);
    expect(layout.nodes).toHaveLength(5);
    expect(layout.edges.filter((e) => e.kind === "partner")).toHaveLength(2);
    expect(layout.edges.filter((e) => e.kind === "child")).toHaveLength(2);
  });
});

describe("render", () => {
  it("renders deterministic SVG with escaped text", () => {
    const source = 'kakeizu 1\nperson a name="<script>alert(1)</script>"\n';
    const first = renderKakeizu(source);
    const second = renderKakeizu(source);
    expect(first.svg).toBe(second.svg);
    expect(first.svg).toContain("&lt;script&gt;");
    expect(first.svg).not.toContain("<script>alert");
    expect(first.svg).toContain('data-person-id="a"');
  });

  it("returns no SVG when there are errors", () => {
    const result = renderKakeizu("kakeizu 1\nperson a gender=robot\n");
    expect(result.svg).toBeNull();
    expect(result.diagnostics.some((d) => d.severity === "error")).toBe(true);
  });

  it("shows life spans and relation dash styles", () => {
    const { svg } = renderKakeizu(`kakeizu 1
person a name="A" birth=1950 death=2020
person b name="B" birth=~1952
person c name="C"
union a + b status=divorced
child c of a + b relation=adopted
`);
    expect(svg).toContain("1950–2020");
    expect(svg).toContain("~1952–");
    expect(svg).toContain("stroke-dasharray");
  });
});

const countCrossings = (layout: NonNullable<ReturnType<typeof renderKakeizu>["layout"]>) => {
  const segs: { u: number; a: { x: number; y: number }; b: { x: number; y: number } }[] = [];
  layout.edges.forEach((e) => {
    for (let i = 1; i < e.points.length; i++) {
      segs.push({ u: e.unionIndex, a: e.points[i - 1], b: e.points[i] });
    }
  });
  let crossings = 0;
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const s = segs[i];
      const t = segs[j];
      if (s.u === t.u) continue;
      const sv = s.a.x === s.b.x;
      const tv = t.a.x === t.b.x;
      if (sv === tv) continue;
      const v = sv ? s : t;
      const h = sv ? t : s;
      if (
        v.a.x > Math.min(h.a.x, h.b.x) + 0.5 &&
        v.a.x < Math.max(h.a.x, h.b.x) - 0.5 &&
        h.a.y > Math.min(v.a.y, v.b.y) + 0.5 &&
        h.a.y < Math.max(v.a.y, v.b.y) - 0.5
      ) {
        crossings++;
      }
    }
  }
  return crossings;
};

describe("japanese notation", () => {
  const source = `kakeizu 1
notation japanese
writing vertical
legend show
person kinmei name="欽明" reading="きんめい" gender=male emphasis=true badge="①"
person oane name="蘇我小姉君" gender=female shape=square
person sushun name="崇峻" gender=male
person adopted name="養子" gender=male
union oane + kinmei
child sushun of oane + kinmei
child adopted of oane + kinmei relation=adopted
`;

  it("parses notation, writing, legend and person attributes", () => {
    const { ast, diagnostics } = parseKakeizu(source);
    expect(diagnostics).toEqual([]);
    expect(ast?.notation).toBe("japanese");
    expect(ast?.writing).toBe("vertical");
    expect(ast?.legend).toBe(true);
    const kinmei = ast?.persons.find((p) => p.id === "kinmei");
    expect(kinmei?.reading).toBe("きんめい");
    expect(kinmei?.badge).toBe("①");
    expect(kinmei?.emphasis).toBe(true);
    expect(ast?.persons.find((p) => p.id === "oane")?.shape).toBe("square");
  });

  it("rejects unknown notation and duplicate directives", () => {
    const bad = parseKakeizu("kakeizu 1\nnotation french\nperson a\n");
    expect(bad.diagnostics.some((d) => d.code === "E010")).toBe(true);
    const dup = parseKakeizu("kakeizu 1\nwriting vertical\nwriting horizontal\nperson a\n");
    expect(dup.diagnostics.some((d) => d.code === "E011")).toBe(true);
    const reserved = parseKakeizu("kakeizu 1\nperson notation\n");
    expect(reserved.diagnostics.some((d) => d.code === "E005")).toBe(true);
  });

  it("draws marriage and adoption as double lines, with legend and badge", () => {
    const { svg } = renderKakeizu(source);
    expect(svg).not.toBeNull();
    // Double lines are drawn as two offset paths per segment: the marriage
    // segment plus the adopted child's three segments give 8 paths, while
    // the biological child is a single path.
    const paths = svg!.match(/<path /g) ?? [];
    expect(paths.length).toBeGreaterThanOrEqual(9);
    expect(svg).toContain("①");
    expect(svg).toContain('data-legend="true"');
    expect(svg).toContain("婚姻");
    // Square persons keep their name only as a tooltip.
    expect(svg).toContain("<title>蘇我小姉君</title>");
    // Vertical writing stacks name characters.
    expect(svg).toContain(">欽</text>");
    expect(svg).toContain(">明</text>");
  });

  it("draws dotted marriage in japanese-dotted notation", () => {
    const { svg } = renderKakeizu(`kakeizu 1
notation japanese-dotted
person a gender=male
person b gender=female
person c
union a + b
child c of a + b relation=adopted
`);
    expect(svg).toContain('stroke-dasharray="2 4"');
  });

  it("marks divorce with an x in japanese notation", () => {
    const { svg } = renderKakeizu(`kakeizu 1
notation japanese
person a
person b
union a + b status=divorced
`);
    // The x mark is a path with two subpaths.
    expect(svg).toMatch(/<path d="M [\d.]+ [\d.]+ L [\d.]+ [\d.]+ M /);
  });

  it("hops child lines over partner lines they cross", () => {
    // A grandchild also linked to the grandparents: the auxiliary line
    // drops through the parents' generation and must hop over their
    // marriage line instead of touching it.
    const { svg, layout, diagnostics } = renderKakeizu(`kakeizu 1
notation japanese
person g1 gender=male
person g2 gender=female
person p1 gender=male
person p2 gender=female
person c
union g1 + g2
union p1 + p2
child p1 of g1 + g2
child c of p1 + p2
child c of g1 + g2 relation=step
`);
    expect(svg).not.toBeNull();
    expect(diagnostics.some((d) => d.code === "W004")).toBe(true);
    // The optimiser may avoid the crossing entirely; when a crossing
    // remains, it must be drawn with a hop.
    const arcs = svg!.match(/ A 7 7 0 0 1 /g) ?? [];
    expect(arcs.length).toBeGreaterThanOrEqual(countCrossings(layout!));
  });
});

describe("generation pinning", () => {
  it("pins a person to a generation and relaxes others around them", () => {
    const { svg, layout, diagnostics } = renderKakeizu(`kakeizu 1
person iname gender=male
person wife gender=female
person kinmei gender=male generation=0
person kid
union wife + kinmei
child wife of iname
child kid of wife + kinmei
`);
    expect(svg).not.toBeNull();
    const gen = (id: string) => layout!.nodes.find((n) => n.person.id === id)!.generation;
    expect(gen("kinmei")).toBe(0);
    expect(gen("iname")).toBe(0);
    expect(gen("wife")).toBe(1);
    expect(gen("kid")).toBe(2);
    // The pinned conflict is explicit intent: no W001.
    expect(diagnostics.some((d) => d.code === "W001")).toBe(false);
    // Marriage line is horizontal even across generations (the
    // upper partner's box stretches down to the other's row).
    const partner = layout!.edges.find((e) => e.kind === "partner")!;
    expect(partner.points.length).toBe(2);
    expect(partner.points[0].y).toBeCloseTo(partner.points[1].y);
  });

  it("rejects invalid generation values", () => {
    for (const value of ["-1", "1.5", '"0"', "x"]) {
      const { diagnostics } = parseKakeizu(`kakeizu 1\nperson a generation=${value}\n`);
      expect(diagnostics.some((d) => d.code === "E010")).toBe(true);
    }
    const reserved = parseKakeizu("kakeizu 1\nperson generation\n");
    expect(reserved.diagnostics.some((d) => d.code === "E005")).toBe(true);
  });

  it("places the sibling bus above the shallowest child", () => {
    // tojiko is pulled a generation deeper by her partner; the bus for
    // umako's children must stay above emishi, not overshoot him.
    const { layout } = renderKakeizu(`kakeizu 1
person umako gender=male
person tojiko gender=female
person emishi gender=male
person shotoku gender=male
person yomei gender=male
person hashihito gender=female
union tojiko + shotoku
union hashihito + yomei
child tojiko of umako
child emishi of umako
child shotoku of hashihito + yomei
`);
    const emishi = layout!.nodes.find((n) => n.person.id === "emishi")!;
    const emishiEdge = layout!.edges.find((e) => e.kind === "child" && e.childId === "emishi")!;
    const busY = Math.min(...emishiEdge.points.map((p) => p.y));
    expect(busY).toBeLessThan(emishi.y);
    // The drop into emishi comes from above, never from below.
    const last = emishiEdge.points[emishiEdge.points.length - 1];
    expect(last.y).toBeCloseTo(emishi.y);
  });

  it("hops at crossings between child lines and buses, and double lines", () => {
    const { svg, layout } = renderKakeizu(`kakeizu 1
notation japanese
person g1 gender=male
person g2 gender=female
person p1 gender=male
person p2 gender=female
person c
union g1 + g2
union p1 + p2
child p1 of g1 + g2
child c of p1 + p2
child c of g1 + g2 relation=adopted
`);
    // Adopted = double line in japanese notation. When a crossing
    // remains after optimisation, each line hops over it.
    const arcs = svg!.match(/ A 7 7 0 0 1 /g) ?? [];
    expect(arcs.length).toBeGreaterThanOrEqual(countCrossings(layout!));
  });
});

describe("line routing", () => {
  it("rounds corners instead of right angles", () => {
    const { svg } = renderKakeizu(`kakeizu 1
person a gender=male
person b gender=female
person c
person d
union a + b
child c of a + b
child d of a + b
`);
    expect(svg).toContain(" Q ");
  });

  it("drops a single child vertically from the centre", () => {
    const { layout } = renderKakeizu(`kakeizu 1
person parent gender=male
person kid
person other
union parent + other
child kid of parent
`);
    const edge = layout!.edges.find((e) => e.childId === "kid")!;
    // Orthogonal routing only: every segment is vertical or horizontal,
    // and the drop into the child is vertical.
    for (let i = 1; i < edge.points.length; i++) {
      const a = edge.points[i - 1];
      const b = edge.points[i];
      expect(a.x === b.x || a.y === b.y).toBe(true);
    }
    const last = edge.points[edge.points.length - 1];
    const beforeLast = edge.points[edge.points.length - 2];
    expect(beforeLast.x).toBeCloseTo(last.x);
  });

  it("never routes a line through a person's box", () => {
    const { ast, layout } = renderKakeizu(`kakeizu 1
person top gender=male generation=0
person father gender=male
person wife gender=female
person kid
union top + wife
child wife of father
child kid of top + wife
`);
    // Every segment either avoids every box or belongs to that person.
    for (const edge of layout!.edges) {
      const own = new Set<string>();
      const union = ast!.unions[edge.unionIndex];
      for (const partner of union.partners) own.add(partner);
      if (edge.childId) own.add(edge.childId);
      for (let i = 1; i < edge.points.length; i++) {
        const a = edge.points[i - 1];
        const b = edge.points[i];
        for (const node of layout!.nodes) {
          if (own.has(node.person.id)) continue;
          const vertical =
            a.x === b.x &&
            a.x > node.x + 2 &&
            a.x < node.x + node.width - 2 &&
            Math.max(Math.min(a.y, b.y), node.y + 2) <
              Math.min(Math.max(a.y, b.y), node.y + node.height - 2);
          const horizontal =
            a.y === b.y &&
            a.y > node.y + 2 &&
            a.y < node.y + node.height - 2 &&
            Math.max(Math.min(a.x, b.x), node.x + 2) <
              Math.min(Math.max(a.x, b.x), node.x + node.width - 2);
          expect(vertical || horizontal).toBe(false);
        }
      }
    }
  });

  it("places marriage partners side by side", () => {
    const { layout } = renderKakeizu(`kakeizu 1
person a gender=male
person b gender=female
person c gender=male
person d gender=female
person e gender=male
union a + b
union c + d
child e of a + b
`);
    const node = (id: string) => layout!.nodes.find((n) => n.person.id === id)!;
    // a and b are neighbours in their generation: nobody between them.
    const gen0 = layout!.nodes
      .filter((n) => n.generation === 0)
      .sort((x, y) => x.cx - y.cx)
      .map((n) => n.person.id);
    expect(Math.abs(gen0.indexOf("a") - gen0.indexOf("b"))).toBe(1);
    expect(Math.abs(gen0.indexOf("c") - gen0.indexOf("d"))).toBe(1);
    expect(node("a").cy).toBeCloseTo(node("b").cy);
  });
});

describe("GEDCOM import", () => {
  const GED551 = `0 HEAD
1 GEDC
2 VERS 5.5.1
1 CHAR UTF-8
0 @I1@ INDI
1 NAME 山田 /太郎/
1 SEX M
1 BIRT
2 DATE 1 APR 1950
2 PLAC 東京都
1 DEAT
2 DATE ABT 2020
1 OCCU 会社員
1 FAMS @F1@
0 @I2@ INDI
1 NAME 山田 /花子/
2 FONE やまだ はなこ
1 SEX F
1 BIRT
2 DATE 1952
1 FAMS @F1@
0 @I3@ INDI
1 NAME 山田 /一郎/
1 SEX M
1 FAMC @F1@
0 @I4@ INDI
1 NAME 佐藤 /美咲/
1 SEX F
1 FAMC @F1@
2 PEDI adopted
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 CHIL @I3@
1 CHIL @I4@
1 MARR
2 DATE 1975
0 @S1@ SOUR
1 TITL 戸籍謄本
0 TRLR
`;

  it("converts a 5.5.1 file to renderable kakeizu source", () => {
    const { source, report } = importGedcom(GED551);
    expect(report.version).toBe("5.5.1");
    expect(report.persons).toBe(4);
    expect(report.unions).toBe(1);
    expect(report.children).toBe(2);
    expect(source).toContain('person I1 name="山田 太郎" gender=male birth=1950-04-01 death=~2020');
    expect(source).toContain('reading="やまだ はなこ"');
    expect(source).toContain("union F1: I1 + I2 status=married since=1975");
    expect(source).toContain("child I4 of F1 relation=adopted order=2");
    const rendered = renderKakeizu(source);
    expect(rendered.diagnostics).toEqual([]);
    expect(rendered.svg).toBeTruthy();
  });

  it("reports dropped information instead of dropping it silently", () => {
    const { report } = importGedcom(GED551);
    const labels = report.dropped.map((d) => d.label);
    expect(labels).toContain("出典レコード（SOUR）");
    expect(labels).toContain("出生の場所");
    expect(labels).toContain("その他のイベント・属性（OCCU）");
  });

  it("handles 7.0 TRAN reading, de facto unions and divorce", () => {
    const ged = `0 HEAD
1 GEDC
2 VERS 7.0
0 @I1@ INDI
1 NAME 佐藤 /健/
2 TRAN さとう けん
3 LANG ja-Hrkt
1 SEX M
0 @I2@ INDI
1 NAME 鈴木 /葵/
1 SEX F
0 @I3@ INDI
1 NAME 佐藤 /凛/
1 SEX F
1 FAMC @F1@
2 PEDI BIRTH
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 CHIL @I3@
0 TRLR
`;
    const { source, report } = importGedcom(ged);
    expect(report.version).toBe("7.0");
    expect(source).toContain('reading="さとう けん"');
    expect(source).toContain("status=partner");
    expect(report.warnings.length).toBeGreaterThan(0);
    expect(renderKakeizu(source).diagnostics).toEqual([]);
  });

  it("approximates ranges and drops non-Gregorian dates with a report", () => {
    const ged = `0 HEAD
1 GEDC
2 VERS 7.0
0 @I1@ INDI
1 NAME A
1 BIRT
2 DATE BET 1900 AND 1905
1 DEAT
2 DATE JULIAN 1 JAN 1950
0 TRLR
`;
    const { source, report } = importGedcom(ged);
    expect(source).toContain("birth=~1900");
    expect(source).not.toContain("death=");
    expect(report.dropped.map((d) => d.label).join()).toContain("表せない形式");
  });
});

describe("long auxiliary lines", () => {
  it("runs in one straight channel instead of hugging box contours", () => {
    // Succession-like chain with a side branch feeding the last person
    // (the Tokugawa Yoshimune pattern).
    const src = `kakeizu 1
person p0 name="初代"
person side name="傍系"
person p1 name="二代"
person p2 name="三代"
person p3 name="四代"
person p4 name="五代"
child side of p0
child p1 of p0
child p2 of p1
child p3 of p2
child p4 of p3 relation=adopted primary=true
child p4 of side
`;
    const { layout, diagnostics } = renderKakeizu(src);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const aux = layout!.edges.find((e) => e.auxiliary && e.childId === "p4");
    expect(aux).toBeTruthy();
    // One vertical channel: at most a jog at each end.
    expect(aux!.points.length).toBeLessThanOrEqual(6);
    const xs = aux!.points.map((p) => p.x);
    const channelX = xs[1];
    expect(xs.filter((x) => x === channelX).length).toBeGreaterThanOrEqual(2);
  });
});

describe("auxiliary link entry offset", () => {
  it("enters offset from centre so lines do not overlap", () => {
    const src = `kakeizu 1
notation japanese
person adopter name="養親"
person father name="実父"
person kid name="子"
child kid of adopter relation=adopted primary=true
child kid of father
`;
    const { layout } = renderKakeizu(src);
    const node = layout!.nodes.find((n) => n.person.id === "kid")!;
    const primary = layout!.edges.find((e) => e.childId === "kid" && !e.auxiliary)!;
    const aux = layout!.edges.find((e) => e.childId === "kid" && e.auxiliary)!;
    const entryX = (e: typeof primary) => e.points[e.points.length - 1].x;
    expect(entryX(primary)).toBeCloseTo(node.cx);
    expect(Math.abs(entryX(aux) - node.cx)).toBeGreaterThanOrEqual(12);
  });
});

describe("sibling order direction", () => {
  const src = (writing: string) => `kakeizu 1
writing ${writing}
person f name="父"
person m name="母"
person a name="長男" birth=2010
person b name="次男" birth=2013
person c name="三男" birth=2016
union f + m
child a of f + m order=1
child b of f + m order=2
child c of f + m order=3
`;
  const cx = (writing: string, id: string) =>
    renderKakeizu(src(writing)).layout!.nodes.find((n) => n.person.id === id)!.cx;

  it("eldest is leftmost in horizontal writing", () => {
    expect(cx("horizontal", "a")).toBeLessThan(cx("horizontal", "b"));
    expect(cx("horizontal", "b")).toBeLessThan(cx("horizontal", "c"));
  });

  it("eldest is rightmost in vertical writing", () => {
    expect(cx("vertical", "a")).toBeGreaterThan(cx("vertical", "b"));
    expect(cx("vertical", "b")).toBeGreaterThan(cx("vertical", "c"));
  });
});

describe("crossing minimisation", () => {
  it("uncrosses children declared in the opposite order to their parents", () => {
    const src = `kakeizu 1
person a1 name="A父"
person a2 name="A母"
person b1 name="B父"
person b2 name="B母"
person bc name="B子"
person ac name="A子"
union a1 + a2
union b1 + b2
child ac of a1 + a2
child bc of b1 + b2
`;
    const nodes = renderKakeizu(src).layout!.nodes;
    const cx = (id: string) => nodes.find((n) => n.person.id === id)!.cx;
    expect(cx("ac")).toBeLessThan(cx("bc"));
  });
});

describe("vertical line alignment", () => {
  it("drops a single parent's trunk exactly from their centre", () => {
    const src = `kakeizu 1
person parent name="親"
person a name="子A"
person b name="子B"
person c name="子C"
child a of parent
child b of parent
child c of parent
`;
    const layout = renderKakeizu(src).layout!;
    const parent = layout.nodes.find((n) => n.person.id === "parent")!;
    for (const edge of layout.edges.filter((e) => e.kind === "child")) {
      expect(edge.points[0].x).toBeCloseTo(parent.cx, 5);
      expect(edge.points[1].x).toBeCloseTo(parent.cx, 5);
    }
  });
});

describe("horizontal line alignment and name clearance", () => {
  it("shifts the person, not the marriage line, when lines would overlap", () => {
    const src = `kakeizu 1
person husband name="夫" generation=0
person wife1 name="妻1" shape=square generation=1
person wife2 name="妻2" shape=square generation=1
person child1 name="子1"
person child2 name="子2"
union husband + wife1
union husband + wife2
child child1 of husband + wife1
child child2 of husband + wife2
`;
    const result = renderKakeizu(src);
    const layout = result.layout!;
    const nodes = new Map(layout.nodes.map((n) => [n.person.id, n]));
    for (const edge of layout.edges.filter((e) => e.kind === "partner")) {
      const ys = edge.points.map((p) => p.y);
      expect(Math.max(...ys) - Math.min(...ys)).toBe(0);
      // The horizontal line passes through the lower partner's
      // centre; separation shifts the person, never the line.
      const partners = result.ast!.unions[edge.unionIndex].partners;
      const lower = partners
        .map((id) => nodes.get(id)!)
        .sort((a, b) => b.generation - a.generation)[0];
      expect(ys[0]).toBeCloseTo(lower.cy, 5);
    }
  });
});

describe("timeline mode （人物年表）", () => {
  const src = `kakeizu 1
mode timeline
direction left-right
person a name="甲" birth=1500 death=1560
person b name="乙" birth=1520 death=1600
`;
  it("draws horizontal bars in declaration order", () => {
    const result = renderKakeizu(src);
    expect(result.diagnostics).toEqual([]);
    expect(result.layout!.timeline!.orientation).toBe("horizontal");
    const [a, b] = result.layout!.nodes;
    expect(a.y).toBeLessThan(b.y);
    expect(a.x).toBeLessThan(b.x);
    expect(result.svg).toContain("甲（60）");
  });

  it("draws vertical bars with top-down direction", () => {
    const result = renderKakeizu(src.replace("left-right", "top-down"));
    expect(result.layout!.timeline!.orientation).toBe("vertical");
    const [a, b] = result.layout!.nodes;
    expect(a.x).toBeLessThan(b.x);
    expect(a.y).toBeLessThan(b.y);
  });

  it("supports BCE dates", () => {
    const result = renderKakeizu(src.replace("birth=1500 death=1560", "birth=~-2589 death=~-2566"));
    expect(result.diagnostics).toEqual([]);
    expect(result.svg).toContain("BC2589");
  });

  it("rejects an unknown mode", () => {
    const result = renderKakeizu(src.replace("mode timeline", "mode chart"));
    expect(result.svg).toBeNull();
  });
});

describe("couple-centre trunk", () => {
  it("drops the child trunk from the couple's centre", () => {
    const src = `kakeizu 1
person father name="父"
person mother name="母"
person a name="子A"
person b name="子B"
union father + mother
child a of father + mother
child b of father + mother
`;
    const layout = renderKakeizu(src).layout!;
    const nodes = new Map(layout.nodes.map((n) => [n.person.id, n]));
    const centre = (nodes.get("father")!.cx + nodes.get("mother")!.cx) / 2;
    for (const edge of layout.edges.filter((e) => e.kind === "child")) {
      expect(edge.points[0].x).toBeCloseTo(centre, 5);
    }
  });
});
