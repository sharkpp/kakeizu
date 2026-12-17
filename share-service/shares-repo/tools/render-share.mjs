#!/usr/bin/env node
/**
 * Generate one share page: s/<id>/index.html (OG meta + redirect to the
 * playground) and s/<id>/og.png (1200x630, rendered by headless Chrome
 * from the library's SVG so it matches the browser rendering).
 *
 * Usage:
 *   node tools/render-share.mjs --id <id> --source-file <path>
 * Environment:
 *   KAKEIZU_LIB      path to the built library entry (dist/index.js)
 *   SHARES_BASE_URL  e.g. https://sharkpp.github.io/kakeizu-shares
 *   PLAYGROUND_URL   e.g. https://sharkpp.github.io/kakeizu/
 *   CHROME_BIN       Chrome/Chromium binary (default: google-chrome)
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const id = option("--id");
const sourceFile = option("--source-file");
if (!id || !/^[0-9a-f]{24}$/.test(id) || !sourceFile) {
  console.error("usage: render-share.mjs --id <24hex> --source-file <path>");
  process.exit(2);
}

const here = dirname(fileURLToPath(import.meta.url));
const libPath = resolve(
  process.env.KAKEIZU_LIB ??
    join(here, "..", ".kakeizu", "packages", "kakeizu", "dist", "index.js"),
);
const { renderKakeizu } = await import(pathToFileURL(libPath).href);

const source = readFileSync(sourceFile, "utf8");
// The card header shows the title, so hide it inside the tree itself.
const result = renderKakeizu(source, { title: false });
const errors = result.diagnostics.filter((d) => d.severity === "error");
if (!result.svg || errors.length > 0) {
  console.error("source does not render:", errors);
  process.exit(1);
}
if (result.ast.persons.length > 500) {
  console.error("too many persons:", result.ast.persons.length);
  process.exit(1);
}

const sharesBase = (
  process.env.SHARES_BASE_URL ?? "https://sharkpp.github.io/kakeizu-shares"
).replace(/\/$/, "");
const playgroundUrl = process.env.PLAYGROUND_URL ?? "https://sharkpp.github.io/kakeizu/";
const title = result.ast.title ?? "家系図";
const description = `${result.ast.persons.length}人の家系図（Kakeizu Playgroundで作成）`;
const escapeHtml = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const outDir = join(process.cwd(), "s", id);
mkdirSync(outDir, { recursive: true });

// --- og.png: title band + the tree fitted into 1200x630. ---
const cardHtml = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><style>
  * { margin: 0; box-sizing: border-box; }
  body {
    width: 1200px; height: 630px; overflow: hidden;
    font-family: "Noto Sans JP", "Hiragino Kaku Gothic ProN", sans-serif;
    background: #ffffff; color: #1c2430;
    display: flex; flex-direction: column;
  }
  header {
    padding: 28px 48px 18px; display: flex; align-items: baseline; gap: 18px;
    border-bottom: 3px solid #2b6cb0;
  }
  header h1 { font-size: 40px; line-height: 1.2; }
  header span { font-size: 20px; color: #5b6672; white-space: nowrap; }
  main { flex: 1; display: grid; place-items: center; padding: 18px 36px; }
  main svg { max-width: 1128px; max-height: 470px; width: auto; height: auto; }
  footer { padding: 0 48px 20px; font-size: 18px; color: #5b6672; }
</style></head><body>
  <header><h1>${escapeHtml(title)}</h1><span>${escapeHtml(description)}</span></header>
  <main>${result.svg}</main>
  <footer>Kakeizu Playground — テキストで家系図を書く</footer>
</body></html>`;
const cardPath = join(outDir, ".card.html");
writeFileSync(cardPath, cardHtml);
try {
  execFileSync(
    process.env.CHROME_BIN ?? "google-chrome",
    [
      "--headless",
      "--disable-gpu",
      "--no-sandbox",
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      "--window-size=1200,630",
      "--virtual-time-budget=3000",
      `--screenshot=${join(outDir, "og.png")}`,
      pathToFileURL(cardPath).href,
    ],
    { stdio: "inherit" },
  );
} finally {
  rmSync(cardPath, { force: true });
}

// --- index.html: OG meta for crawlers, redirect for humans. ---
const encoded = Buffer.from(source, "utf8")
  .toString("base64")
  .replace(/\+/g, "-")
  .replace(/\//g, "_")
  .replace(/=+$/, "");
const target = `${playgroundUrl}#s=p1.${encoded}`;
const pageUrl = `${sharesBase}/s/${id}/`;
const imageUrl = `${sharesBase}/s/${id}/og.png`;
writeFileSync(
  join(outDir, "index.html"),
  `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)} | Kakeizu Playground</title>
<meta name="description" content="${escapeHtml(description)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Kakeizu Playground">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${pageUrl}">
<meta property="og:image" content="${imageUrl}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${escapeHtml(title)}の家系図">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(description)}">
<meta name="twitter:image" content="${imageUrl}">
<meta http-equiv="refresh" content="0; url=${escapeHtml(target)}">
<script>location.replace(${JSON.stringify(target)});</script>
</head>
<body>
<p><a href="${escapeHtml(target)}">${escapeHtml(title)}を Kakeizu Playground で開く</a></p>
</body>
</html>
`,
);
writeFileSync(join(outDir, "source.kakeizu"), source);
console.log(`generated s/${id}/ (og.png + index.html)`);
