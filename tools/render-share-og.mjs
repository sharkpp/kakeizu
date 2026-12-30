#!/usr/bin/env node
/**
 * Render the authoritative 1200x630 OG thumbnail for one share, from the
 * source, with headless Chrome (matches browser rendering, Japanese fonts
 * resolved on the runner). CI then PUTs it to the Worker, replacing the
 * browser-generated provisional thumbnail. See docs/share-thumbnail.md.
 *
 * Usage:
 *   node tools/render-share-og.mjs --source-file <path> --out <png path>
 * Environment:
 *   CHROME_BIN  Chrome/Chromium binary (default: google-chrome)
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const sourceFile = option("--source-file");
const outFile = option("--out");
if (!sourceFile || !outFile) {
  console.error("usage: render-share-og.mjs --source-file <path> --out <png path>");
  process.exit(2);
}

const here = dirname(fileURLToPath(import.meta.url));
const libPath = resolve(join(here, "..", "packages", "kakeizu", "dist", "index.js"));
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

const title = result.ast.title ?? "家系図";
const description = `${result.ast.persons.length}人の家系図（Kakeizu Playgroundで作成）`;
const escapeHtml = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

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
  main svg { max-width: 1128px; max-height: 440px; width: auto; height: auto; }
  footer { padding: 0 48px 20px; font-size: 18px; color: #5b6672; }
</style></head><body>
  <header><h1>${escapeHtml(title)}</h1><span>${escapeHtml(description)}</span></header>
  <main>${result.svg}</main>
  <footer>Kakeizu Playground — テキストで家系図を書く</footer>
</body></html>`;

const workDir = mkdtempSync(join(tmpdir(), "kakeizu-og-"));
const cardPath = join(workDir, "card.html");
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
      `--screenshot=${resolve(outFile)}`,
      pathToFileURL(cardPath).href,
    ],
    { stdio: "inherit" },
  );
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
console.log(`rendered ${outFile}`);
