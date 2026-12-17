# 共有サービス（未デプロイの雛形）

設計は [`../docs/share-thumbnail.md`](../docs/share-thumbnail.md) を参照。

- `worker/` — 受付 Worker（Cloudflare Workers）。保存なし、検証と
  `repository_dispatch` の発行だけを行う。
- `shares-repo/` — `kakeizu-shares` リポジトリにそのまま置く中身。
  GitHub Actions が共有ページと OG サムネイル（1200×630 PNG）を生成し、
  GitHub Pages で配信する。

プレイグランド側は `VITE_SHARE_API_URL`（Worker の URL）が
ビルド時に設定されている場合のみこのサービスを使う。
未設定の場合はフラグメント方式の共有リンクだけが動く。
