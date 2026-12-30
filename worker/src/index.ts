/**
 * Kakeizu playground + share service on one Cloudflare Worker.
 *
 * - Static Assets serve the playground (apps/playground/dist).
 * - POST /api/shares stores {source, provisional PNG} in KV and returns a
 *   share URL immediately (client-generated thumbnail).
 * - The same request fires a GitHub Actions repository_dispatch; CI
 *   re-renders the thumbnail from the source and PUTs it back to
 *   /api/shares/<id>/og, replacing the provisional image (verified).
 * - GET /s/<id>/ returns OG meta for crawlers and redirects humans to the
 *   playground with the source in the fragment.
 * - GET /s/<id>/og.png serves the stored PNG (?v=2 after verification so
 *   crawlers that cached the provisional image refetch).
 *
 * See docs/share-thumbnail.md.
 */
import { parseKakeizu } from "../../packages/kakeizu/src/index.js";

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  SHARES: {
    get(key: string, type: "text"): Promise<string | null>;
    get(key: string, type: "arrayBuffer"): Promise<ArrayBuffer | null>;
    put(key: string, value: string | ArrayBuffer): Promise<void>;
  };
  /** Repository running the share-og workflow, e.g. sharkpp/kakeizu */
  GITHUB_REPO?: string;
  /** Fine-grained PAT that can dispatch workflows on GITHUB_REPO. */
  GITHUB_TOKEN?: string;
  /** Bearer secret CI uses to replace the thumbnail. */
  SHARE_CALLBACK_SECRET?: string;
  /** Optional Turnstile secret; when set, share requests need a token. */
  TURNSTILE_SECRET?: string;
}

const MAX_SOURCE_BYTES = 32 * 1024;
const MAX_PNG_BYTES = 2 * 1024 * 1024;
const MAX_PERSONS = 500;
const ID_PATTERN = /^[0-9a-f]{24}$/;

interface ShareRecord {
  source: string;
  title: string;
  persons: number;
  createdAt: string;
  verified: boolean;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function shareId(source: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 24);
}

/** PNG signature + IHDR dimensions; must be exactly 1200x630. */
function isOgPng(bytes: Uint8Array): boolean {
  if (bytes.length < 24) return false;
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!signature.every((b, i) => bytes[i] === b)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(16) === 1200 && view.getUint32(20) === 630;
}

function base64ToBytes(text: string): Uint8Array | null {
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function base64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function verifyTurnstile(
  env: Env,
  token: string | undefined,
  ip: string | null,
): Promise<boolean> {
  if (!env.TURNSTILE_SECRET) return true;
  if (!token) return false;
  const form = new FormData();
  form.set("secret", env.TURNSTILE_SECRET);
  form.set("response", token);
  if (ip) form.set("remoteip", ip);
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: form,
  });
  if (!response.ok) return false;
  const result = (await response.json()) as { success?: boolean };
  return result.success === true;
}

async function dispatchGeneration(env: Env, id: string, source: string): Promise<boolean> {
  if (!env.GITHUB_REPO || !env.GITHUB_TOKEN) return false;
  const response = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/dispatches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "kakeizu-share-worker",
    },
    body: JSON.stringify({
      event_type: "kakeizu-share",
      client_payload: { id, source_b64: base64Utf8(source) },
    }),
  });
  return response.status === 204;
}

async function createShare(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  let body: { source?: unknown; png?: unknown; turnstileToken?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: "JSONとして読めませんでした" }, 400);
  }
  const source = typeof body.source === "string" ? body.source : "";
  const pngBase64 = typeof body.png === "string" ? body.png : "";
  if (!source || new TextEncoder().encode(source).length > MAX_SOURCE_BYTES) {
    return json({ error: "ソースが大きすぎます（上限32KB）" }, 413);
  }
  const png = base64ToBytes(pngBase64);
  if (!png || png.length > MAX_PNG_BYTES || !isOgPng(png)) {
    return json({ error: "サムネイルは1200x630のPNGである必要があります" }, 400);
  }
  const parsed = parseKakeizu(source);
  if (!parsed.ast || parsed.diagnostics.some((d) => d.severity === "error")) {
    return json({ error: "ソースにエラーがあるため共有できません" }, 422);
  }
  if (parsed.ast.persons.length > MAX_PERSONS) {
    return json({ error: `人物数が多すぎます（上限${MAX_PERSONS}人）` }, 422);
  }
  const token = typeof body.turnstileToken === "string" ? body.turnstileToken : undefined;
  if (!(await verifyTurnstile(env, token, request.headers.get("CF-Connecting-IP")))) {
    return json({ error: "Turnstileの検証に失敗しました" }, 403);
  }

  const id = await shareId(source);
  const url = new URL(`/s/${id}/`, request.url).toString();
  const existing = await env.SHARES.get(`share:${id}`, "text");
  if (existing) {
    const record = JSON.parse(existing) as ShareRecord;
    return json({ id, url, status: "ready", verified: record.verified });
  }
  const record: ShareRecord = {
    source,
    title: parsed.ast.title ?? "家系図",
    persons: parsed.ast.persons.length,
    createdAt: new Date().toISOString(),
    verified: false,
  };
  await env.SHARES.put(`og:${id}`, png.buffer as ArrayBuffer);
  await env.SHARES.put(`share:${id}`, JSON.stringify(record));
  // CI re-renders and replaces the provisional thumbnail; failure only
  // means the provisional image stays.
  ctx.waitUntil(dispatchGeneration(env, id, source));
  return json({ id, url, status: "ready", verified: false }, 201);
}

async function replaceOg(request: Request, env: Env, id: string): Promise<Response> {
  if (!env.SHARE_CALLBACK_SECRET) return json({ error: "callback disabled" }, 503);
  if (request.headers.get("Authorization") !== `Bearer ${env.SHARE_CALLBACK_SECRET}`) {
    return json({ error: "unauthorized" }, 401);
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_PNG_BYTES || !isOgPng(bytes)) {
    return json({ error: "1200x630のPNGである必要があります" }, 400);
  }
  const existing = await env.SHARES.get(`share:${id}`, "text");
  if (!existing) return json({ error: "not found" }, 404);
  const record = JSON.parse(existing) as ShareRecord;
  record.verified = true;
  await env.SHARES.put(`og:${id}`, bytes.buffer as ArrayBuffer);
  await env.SHARES.put(`share:${id}`, JSON.stringify(record));
  return json({ id, verified: true });
}

async function sharePage(request: Request, env: Env, id: string): Promise<Response> {
  const existing = await env.SHARES.get(`share:${id}`, "text");
  if (!existing) return new Response("not found", { status: 404 });
  const record = JSON.parse(existing) as ShareRecord;
  const origin = new URL(request.url).origin;
  const pageUrl = `${origin}/s/${id}/`;
  const imageUrl = `${origin}/s/${id}/og.png?v=${record.verified ? 2 : 1}`;
  const encoded = base64Utf8(record.source)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  const target = `${origin}/#s=p1.${encoded}`;
  const title = escapeHtml(record.title);
  const description = escapeHtml(`${record.persons}人の家系図（Kakeizu Playgroundで作成）`);
  return new Response(
    `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>${title} | Kakeizu Playground</title>
<meta name="description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Kakeizu Playground">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${pageUrl}">
<meta property="og:image" content="${imageUrl}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${title}の家系図">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="${imageUrl}">
<meta http-equiv="refresh" content="0; url=${escapeHtml(target)}">
<script>location.replace(${JSON.stringify(target)});</script>
</head>
<body>
<p><a href="${escapeHtml(target)}">${title}を Kakeizu Playground で開く</a></p>
</body>
</html>
`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" } },
  );
}

async function shareOg(env: Env, id: string): Promise<Response> {
  const png = await env.SHARES.get(`og:${id}`, "arrayBuffer");
  if (!png) return new Response("not found", { status: 404 });
  return new Response(png, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=86400",
    },
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "POST" && path === "/api/shares") {
      return createShare(request, env, ctx);
    }
    const ogPut = /^\/api\/shares\/([0-9a-f]{24})\/og$/.exec(path);
    if (request.method === "PUT" && ogPut) return replaceOg(request, env, ogPut[1]);
    const status = /^\/api\/shares\/([0-9a-f]{24})$/.exec(path);
    if (request.method === "GET" && status) {
      const existing = await env.SHARES.get(`share:${status[1]}`, "text");
      if (!existing) return json({ error: "not found" }, 404);
      const record = JSON.parse(existing) as ShareRecord;
      return json({
        id: status[1],
        url: new URL(`/s/${status[1]}/`, request.url).toString(),
        status: "ready",
        verified: record.verified,
      });
    }
    const page = /^\/s\/([0-9a-f]{24})\/?$/.exec(path);
    if (request.method === "GET" && page) return sharePage(request, env, page[1]);
    const og = /^\/s\/([0-9a-f]{24})\/og\.png$/.exec(path);
    if (request.method === "GET" && og) return shareOg(env, og[1]);
    if (path.startsWith("/api/") || path.startsWith("/s/")) {
      return json({ error: "not found" }, 404);
    }
    return env.ASSETS.fetch(request);
  },
};
