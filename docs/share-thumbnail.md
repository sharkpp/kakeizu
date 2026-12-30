# 共有リンクと OG サムネイル

「共有リンクを作ると、SNS に投稿したときにニュースサイトのように
リンク＋サムネイル（家系図の描画結果）が表示される」機能。
方針は **サーバーで処理する内容をできるだけ少なく、できるだけ安価に**。

## 構成（即時発行＋CI 差し替え）

プレイグランドと共有サービスは同じ Cloudflare Worker
（`worker/src/index.ts`）に同居する。

```
プレイグランド
  │  POST /api/shares { source, png }   ← ブラウザが 1200x630 PNG を生成
  ▼
Worker（Static Assets + KV）
  │  検証（ソース32KB・人物500人・PNG寸法）→ id = sha256(source)[:24]
  │  KV に保存して共有 URL を即発行（仮サムネイル公開）
  │  同時に repository_dispatch で GitHub Actions を起動
  ▼
GitHub Actions（.github/workflows/share-og.yml、concurrency で直列）
  │  ライブラリで描画 → Chrome で 1200x630 PNG（tools/render-share-og.mjs）
  │  PUT /api/shares/<id>/og（Bearer シークレット）で差し替え
  ▼
Worker が verified=true にし、og:image の URL を ?v=2 に切り替える
```

- `GET /s/<id>/` — OG メタ入り HTML（クローラ用）。人間は
  プレイグランド（ソース入りフラグメント）へリダイレクト。
- `GET /s/<id>/og.png` — KV の PNG。差し替え後は `?v=2` で参照される
  ので、仮画像をキャッシュしたクローラも再取得で正式版になる。
- ID はコンテンツハッシュ。同じソースは同じ URL（冪等）。
- API に届かない環境（静的ホスティング等）では、プレイグランドは
  従来のフラグメント共有リンクに自動でフォールバックする。

なぜこの形か:

- 静的ホスティングだけでは共有ごとの OG メタ／PNG を出せない
  （フラグメントはサーバーに届かず、og:image に SVG は使えない）。
- Worker 無料枠の CPU 10ms/回では PNG 化（resvg 等）が収まらないため、
  サーバー描画はしない。ブラウザ生成なら即時で無料。
- ブラウザ生成 PNG はソースと一致する保証がないため、CI が
  ソースから描き直して数分後に差し替える。任意画像が公開される窓は
  その数分だけに限定される。
- 保存先は KV（無料枠: 保存1GB・書き込み1000回/日）。削除は
  KV のキーを消すだけできれいに消える。

## 濫用・安全対策

- **Turnstile**（任意）: `TURNSTILE_SECRET` を設定すると共有に必須。
  プレイグランド側は `VITE_TURNSTILE_SITE_KEY` で有効化。
- **レート制限**: Cloudflare のレート制限ルールで `/api/shares` を
  IP ごとに例えば 10回/分・100回/日に制限する（ダッシュボード設定）。
- **上限**: ソース 32KB、人物 500人、PNG は 1200x630・2MB まで。
  パースエラーのソースは受け付けない。
- **公開の明示**: 送信前に UI で「内容が公開される」ことを確認させる
  （家系図は個人情報のため必須）。
- **削除**: `npx wrangler kv key delete --binding SHARES "share:<id>"`
  と `"og:<id>"`。削除依頼の受け口は運用で用意する。

## 費用

| 項目               | 想定                              | 費用                   |
| ------------------ | --------------------------------- | ---------------------- |
| Cloudflare Workers | 静的配信＋受付・配信              | 無料枠内（10万req/日） |
| Workers KV         | 共有1件あたり PNG+ソース          | 無料枠内（保存1GB）    |
| Turnstile          | 共有ボタン押下時のみ              | 無料                   |
| GitHub Actions     | 公開リポジトリ、1共有あたり1〜2分 | 無料（標準ランナー）   |

## セットアップ（デプロイ時の手作業）

1. KV 名前空間を作り、発行された id を `wrangler.jsonc` に入れる。

   ```sh
   npx wrangler kv namespace create SHARES
   ```

2. Worker のシークレットを登録する。

   ```sh
   npx wrangler secret put GITHUB_TOKEN          # repository_dispatch 用 PAT
   npx wrangler secret put SHARE_CALLBACK_SECRET # 任意の長いランダム文字列
   npx wrangler secret put TURNSTILE_SECRET      # 任意
   ```

   `GITHUB_TOKEN` は fine-grained PAT で対象リポジトリの
   Contents: write（dispatch に必要）だけに絞る。

3. GitHub リポジトリ側に登録する。
   - Secret `SHARE_CALLBACK_SECRET`（Worker と同じ値）
   - Variable `SHARE_API_URL`（例: `https://kakeizu.<sub>.workers.dev`）

4. デプロイする（`docs/deploy-cloudflare.md`）。
   Turnstile を使う場合はビルド時に `VITE_TURNSTILE_SITE_KEY` を渡す。

シークレット未設定でも共有自体は動く（仮サムネイルのままになる）。
