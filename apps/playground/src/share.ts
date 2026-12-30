/**
 * Share links carry the whole source in the URL fragment, compressed with
 * deflate-raw when the browser supports CompressionStream. No server is
 * involved; the fragment never leaves the browser.
 *
 * Format: #s=s1.<base64url(deflate-raw(utf8(source)))>
 *         #s=p1.<base64url(utf8(source))>   (fallback)
 */

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(text: string): Uint8Array {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function pipeThrough(
  bytes: Uint8Array,
  stream: CompressionStream | DecompressionStream,
): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  void writer.write(bytes as BufferSource);
  void writer.close();
  const chunks: Uint8Array[] = [];
  const reader = stream.readable.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export async function encodeSource(source: string): Promise<string> {
  const bytes = new TextEncoder().encode(source);
  if (typeof CompressionStream !== "undefined") {
    try {
      const compressed = await pipeThrough(bytes, new CompressionStream("deflate-raw"));
      if (compressed.length < bytes.length) {
        return `s1.${bytesToBase64Url(compressed)}`;
      }
    } catch {
      // Fall through to the plain encoding.
    }
  }
  return `p1.${bytesToBase64Url(bytes)}`;
}

export async function decodeSource(value: string): Promise<string | null> {
  try {
    const dot = value.indexOf(".");
    if (dot < 0) return null;
    const kind = value.slice(0, dot);
    const bytes = base64UrlToBytes(value.slice(dot + 1));
    if (kind === "p1") return new TextDecoder().decode(bytes);
    if (kind === "s1" && typeof DecompressionStream !== "undefined") {
      const plain = await pipeThrough(bytes, new DecompressionStream("deflate-raw"));
      return new TextDecoder().decode(plain);
    }
    return null;
  } catch {
    return null;
  }
}

/** Source encoded in the current URL (#s=... or ?s=...), if any. */
export function encodedSourceFromLocation(): string | null {
  const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
  const fromHash = hash.get("s");
  if (fromHash) return fromHash;
  return new URLSearchParams(location.search).get("s");
}

export async function shareUrl(source: string): Promise<string> {
  const encoded = await encodeSource(source);
  const url = new URL(location.href);
  url.hash = `s=${encoded}`;
  url.search = "";
  return url.toString();
}

export interface ShareStatus {
  id: string;
  status: "ready";
  url: string;
  /** True once CI has re-rendered and replaced the provisional thumbnail. */
  verified: boolean;
}

/**
 * Create a public share page with an OG thumbnail (docs/share-thumbnail.md).
 * The browser-generated PNG is published immediately as a provisional
 * thumbnail; CI re-renders it from the source and replaces it minutes later.
 */
export async function requestShare(
  apiUrl: string,
  source: string,
  pngBase64: string,
  turnstileToken?: string,
): Promise<ShareStatus> {
  const response = await fetch(`${apiUrl.replace(/\/$/, "")}/api/shares`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source, png: pngBase64, turnstileToken }),
  });
  const body = (await response.json().catch(() => ({}))) as ShareStatus & { error?: string };
  if (!response.ok) {
    throw new Error(body.error ?? `共有の受付に失敗しました (${response.status})`);
  }
  return body;
}

export async function fetchShareStatus(apiUrl: string, id: string): Promise<ShareStatus> {
  const response = await fetch(`${apiUrl.replace(/\/$/, "")}/api/shares/${id}`);
  if (!response.ok) {
    throw new Error(`状態確認に失敗しました (${response.status})`);
  }
  return (await response.json()) as ShareStatus;
}
