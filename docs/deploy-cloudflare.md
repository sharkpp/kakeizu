# Cloudflare Workers で公開する

プレイグランド（`apps/playground`）と共有サービス
（`worker/src/index.ts`）を 1 つの Cloudflare Worker として公開する手順。
静的ファイルは Static Assets、共有 API とサムネイル配信は Worker が担う。
無料枠で公開できる。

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

3. 共有サービス用の KV 名前空間を作り、発行された id を
   `wrangler.jsonc` の `kv_namespaces` に入れる。
   シークレットの登録は `docs/share-thumbnail.md` のセットアップ参照。

   ```sh
   npx wrangler kv namespace create SHARES
   ```

4. デプロイする。設定はリポジトリ直下の `wrangler.jsonc`
   （Worker 名 `kakeizu`、配信対象 `apps/playground/dist`）。

   ```sh
   npx wrangler deploy
   ```

5. 出力される URL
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
- **共有サムネイル（OG 画像）**: 同じ Worker が共有 API も担う。
  KV とシークレットの設定は `docs/share-thumbnail.md` 参照。
- Wrangler は `npx` 経由で都度取得する（devDependency には入れていない）。
  npm の取得はプロジェクトの `.npmrc` により Takumi Guard 経由になる。
