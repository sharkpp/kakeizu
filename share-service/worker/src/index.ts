/**
 * Kakeizu share intake worker.
 *
 * Deliberately tiny and stateless: validate, hash, check whether the share
 * page already exists, and if not ask GitHub Actions to generate it
 * (see docs/share-thumbnail.md). No storage, no rendering here, so it fits
 * comfortably in the Cloudflare Workers free tier (10 ms CPU / request).
 */

export interface Env {
  /** Public base URL of the shares site, e.g. https://sharkpp.github.io/kakeizu-shares */
  SHARES_BASE_URL: string;
  /** Repository that generates shares, e.g. sharkpp/kakeizu-shares */
  GITHUB_REPO: string;
  /** Fine-grained PAT with Contents: write on GITHUB_REPO only. */
  GITHUB_TOKEN: string;
  /** Origin allowed to call this API, e.g. https://sharkpp.github.io */
  ALLOWED_ORIGIN: string;
  /** Optional Turnstile secret; when set, requests must carry a token. */
  TURNSTILE_SECRET?: string;
}

/** Source size cap. base64 inflates by 4/3 and the dispatch payload must
 * stay under GitHub's 64 KB client_payload limit. */
const MAX_SOURCE_BYTES = 32 * 1024;
const ID_PATTERN = /^[0-9a-f]{24}$/;

function corsHeaders(env: Env): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}

function json(env: Env, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(env) },
  });
}

async function shareId(source: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 24);
}

function shareUrl(env: Env, id: string): string {
  return `${env.SHARES_BASE_URL.replace(/\/$/, "")}/s/${id}/`;
}

async function isReady(env: Env, id: string): Promise<boolean> {
  const response = await fetch(shareUrl(env, id), { method: "HEAD" });
  return response.ok;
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

function base64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function dispatchGeneration(env: Env, id: string, source: string): Promise<boolean> {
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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(env) });
    }

    const statusMatch = /^\/api\/shares\/([0-9a-f]{24})$/.exec(url.pathname);
    if (request.method === "GET" && statusMatch) {
      const id = statusMatch[1];
      const ready = await isReady(env, id);
      return json(env, {
        id,
        status: ready ? "ready" : "pending",
        url: shareUrl(env, id),
      });
    }

    if (request.method === "POST" && url.pathname === "/api/shares") {
      let body: { source?: unknown; turnstileToken?: unknown };
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return json(env, { error: "JSONボディが必要です" }, 400);
      }
      if (typeof body.source !== "string" || body.source.length === 0) {
        return json(env, { error: "source が必要です" }, 400);
      }
      if (new TextEncoder().encode(body.source).length > MAX_SOURCE_BYTES) {
        return json(env, { error: `source は ${MAX_SOURCE_BYTES} バイトまでです` }, 413);
      }
      const human = await verifyTurnstile(
        env,
        typeof body.turnstileToken === "string" ? body.turnstileToken : undefined,
        request.headers.get("CF-Connecting-IP"),
      );
      if (!human) {
        return json(env, { error: "人間確認に失敗しました" }, 403);
      }

      const id = await shareId(body.source);
      if (!ID_PATTERN.test(id)) {
        return json(env, { error: "内部エラー" }, 500);
      }
      if (await isReady(env, id)) {
        return json(env, { id, status: "ready", url: shareUrl(env, id) });
      }
      const dispatched = await dispatchGeneration(env, id, body.source);
      if (!dispatched) {
        return json(env, { error: "生成の受付に失敗しました" }, 502);
      }
      return json(env, { id, status: "pending", url: shareUrl(env, id) }, 202);
    }

    return json(env, { error: "not found" }, 404);
  },
};
