# Cloudflare Workers で公開する

プレイグランド（`apps/playground`）を Cloudflare Workers の
Static Assets として公開する手順。静的ファイル配信のみで、
Worker スクリプトは不要。無料枠で公開できる。

## 前提

- Cloudflare アカウント（無料）
- Node.js / npm（このリポジトリの開発環境と同じ）

## 手順

1. 依存をインストールしてビルドする。

   ```sh
   npm install
   npm run build
   ```

2. Wrangler（Cloudflare 公式 CLI）でログインする。
   ブラウザが開いて Cloudflare への認可を求められる。

   ```sh
   npx wrangler login
   ```

3. デプロイする。設定はリポジトリ直下の `wrangler.jsonc`
   （Worker 名 `kakeizu`、配信対象 `apps/playground/dist`）。

   ```sh
   npx wrangler deploy
   ```

4. 出力される URL
   `https://kakeizu.<アカウントのサブドメイン>.workers.dev`
   を開いて確認する。

更新時は `npm run build && npx wrangler deploy` を繰り返すだけ。

## 補足

- **独自ドメイン**: Cloudflare ダッシュボードで対象 Worker の
  Settings → Domains & Routes からカスタムドメインを追加できる
  （ドメインが同じ Cloudflare アカウントで管理されている場合）。
  `wrangler.jsonc` に `routes` を書く方法もある。
- **GitHub 連携（Workers Builds）**: ダッシュボードの
  Workers & Pages → 対象 Worker → Settings → Builds から
  リポジトリを接続すると、push のたびに自動ビルド・デプロイできる。
  ビルドコマンドは `npm run build`、デプロイコマンドは
  `npx wrangler deploy`。
- **共有サムネイル（OG 画像）**: この公開だけでは共有ごとの
  サムネイルは出ない（共有リンクはフラグメント方式のため）。
  必要になったら `docs/share-thumbnail.md` の受付 Worker 構成を
  追加する。その場合も同じ Cloudflare アカウントでよい。
- Wrangler は `npx` 経由で都度取得する（devDependency には入れていない）。
  npm の取得はプロジェクトの `.npmrc` により Takumi Guard 経由になる。
