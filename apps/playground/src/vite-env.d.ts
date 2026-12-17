/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Share intake worker base URL. Unset: fragment links only. */
  readonly VITE_SHARE_API_URL?: string;
  /** Cloudflare Turnstile site key for the share API. */
  readonly VITE_TURNSTILE_SITE_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
