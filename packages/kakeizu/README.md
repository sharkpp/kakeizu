# kakeizu

A strict text language and a dependency-free TypeScript renderer for
family trees （家系図）. Parse, lay out and render to SVG in the browser
or in Node. No DOM, no dependencies, deterministic output.

The language specification is [SPEC.md](./SPEC.md) (version 1):
grammar, semantic rules and diagnostic codes are normative, and unknown
statements, attributes or values are errors rather than being ignored.

```kakeizu
kakeizu 1
title "山田家"

person taro   name="山田 太郎" gender=male   birth=1950-04-01 death=2020-01-02
person hanako name="山田 花子" gender=female birth=1952
person ichiro name="山田 一郎" gender=male   birth=1978

union taro + hanako status=married since=1975
child ichiro of taro + hanako
```

```ts
import { renderKakeizu, parseKakeizu, layoutKakeizu } from "kakeizu";

const { svg, width, height, diagnostics } = renderKakeizu(source, {
  // direction: "left-right",
  // theme: "warm",
  // notation: "japanese", // double-line marriage/adoption, as in Japanese charts
  // writing: "vertical",  // vertical names with furigana (reading attr)
  // background: false, // transparent
});
```

- `parseKakeizu(source)` → `{ ast, diagnostics }`
- `layoutKakeizu(ast, options?)` → node/edge geometry
- `renderKakeizu(source | ast, options?)` → `{ svg, width, height, ast, layout, diagnostics }`

When the source has errors, `svg` is `null` and `diagnostics` lists
every problem with line, column and a stable error code.
The same input always produces byte-identical SVG.

MIT licensed.
