# Kakeizu（家系図）

テキストで家系図を書き、自動レイアウトして SVG に描画するツール。
Mermaid とそのプレイグランドの関係を目指し、描画ライブラリと
プレイグランドを分離している。

- **`packages/kakeizu`** — 描画ライブラリ。依存ゼロの TypeScript。
  パーサ・レイアウト・SVG 生成だけを持ち、ブラウザでも Node でも動く。
  単体で抜き出して使える。
- **`apps/playground`** — プレイグランド（Vite + React +
  React Aria Components + Tabler Icons）。ライブラリに依存するが、
  逆方向の依存はない。
- **`share-service/`** — 共有リンクの OG サムネイル生成の雛形（未デプロイ）。
  設計は [`docs/share-thumbnail.md`](docs/share-thumbnail.md)。

## 記述言語

仕様は [`packages/kakeizu/SPEC.md`](packages/kakeizu/SPEC.md) が規範。
文法・意味規則・エラーコードまで厳格に定め、未知の文・属性・値は
黙って受け入れずエラーにする。

```kakeizu
kakeizu 1
title "山田家"

person taro   name="山田 太郎" gender=male   birth=1950-04-01 death=2020-01-02
person hanako name="山田 花子" gender=female birth=1952
person ichiro name="山田 一郎" gender=male   birth=1978

union taro + hanako status=married since=1975
child ichiro of taro + hanako
```

人物・婚姻（union）・親子（child）を ID で参照する。再婚・離婚・養子・
単親・部分的な日付（`birth=1952`、`birth=~1900`、`birth=unknown`）に対応。

日本の系図の慣習にも対応する。`notation japanese` で婚姻・養子を二重線
（＝／‖）に、`notation japanese-dotted` で氏族系図式の点線に切り替えられ、
`writing vertical` で縦書き＋ふりがな（`reading`）、無名の配偶者は
`shape=square` の小四角、天皇・当主などは `emphasis=true` と `badge="①"` で
強調できる。プレイグランドのサンプル「聖徳太子の系図（日本式表記）」が
その組み合わせ例。線が交差する箇所は半円で跳び越し、`legend show` で
凡例も描ける。

## ライブラリの使い方

```ts
import { renderKakeizu, parseKakeizu, layoutKakeizu } from "kakeizu";

const { svg, width, height, diagnostics } = renderKakeizu(source);
if (svg) {
  // svg は外部リソースを参照しない単一の SVG 文字列
}
```

エラーがある場合は `svg` が `null` になり、`diagnostics` に
行・列・エラーコード付きで問題が返る。同じ入力からは常に
バイト単位で同一の SVG が得られる。

## 開発

```sh
npm install        # .npmrc により Takumi Guard 経由で取得する
npm run dev        # プレイグランドの開発サーバー
npm test           # ライブラリのテスト
npm run build      # ライブラリ + プレイグランドのビルド
npm run check      # lint / format / 型チェック
```

パッケージ取得は [Takumi Guard](https://shisho.dev/docs/ja/t/guard/quickstart/)
経由にしている（ルートの `.npmrc`）。外す場合は `.npmrc` を削除する。
なお Takumi Guard は読み取り専用プロキシのため、npm への公開時は
`--registry=https://registry.npmjs.org/` を明示すること。

## 共有リンク

プレイグランドの共有リンクは、既定ではソースを圧縮して URL フラグメントに
埋め込む方式（サーバー不要・即時）。SNS 向けのサムネイル付き共有は
CI キュー生成方式を設計済みで、雛形も用意してある。
詳細と費用見積もりは [`docs/share-thumbnail.md`](docs/share-thumbnail.md)。

## ライセンス

MIT（[`LICENSE`](LICENSE)）。同梱アセットは自作の favicon のみ。
依存パッケージのライセンスは React / React DOM / Tabler Icons が MIT、
React Aria Components が Apache-2.0。
