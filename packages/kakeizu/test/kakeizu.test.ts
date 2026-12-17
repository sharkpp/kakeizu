import { describe, expect, it } from "vite-plus/test";
import { layoutKakeizu, parseKakeizu, renderKakeizu } from "../src/index.js";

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
