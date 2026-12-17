# GEDCOM と kakeizu 記法の対応（欠損なし変換の検討）

GEDCOM（FamilySearch GEDCOM 7.0 系が現行、実務では 5.5.1 も広く使われる）の
内容を kakeizu 記法へ**欠損なく**変換できるか、必要な仕様を洗い出した記録。

## 結論

- **現行記法（仕様 v1）のままでは欠損なく変換できない。** kakeizu は
  「家系図を描くための言語」で、GEDCOM は「系譜データベースの交換形式」。
  GEDCOM には図に現れない情報（出典・引用、メディア、研究メタデータ、
  イベント全般、拡張タグ）が大量にある。
- 欠損なし変換には、記法を次の3層に分けて拡張する必要がある。
  1. **図に関わる意味情報**（名前の複数形・日付の詳細・場所・関係の種別など）
     → 意味のある文として取り込む
  2. **系譜データ全般**（イベント・属性・出典・ノート・メディア・関連人物）
     → 汎用の文（`event` / `fact` / `source` など）として取り込む
  3. **未知・拡張構造**（ベンダー拡張 `_TAG` など）
     → 原文保存の逃げ道（raw 保存）がなければ原理的に欠損する
- 逆向き（kakeizu → GEDCOM）も、描画指定（表記・テーマ・縦書き・世代固定・
  強調・バッジ等）は GEDCOM 標準に置き場所がなく、拡張タグ `_KZ*` が必要。

## GEDCOM の構造の棚卸し

GEDCOM は「レベル番号＋タグ＋値」の階層テキスト。レコード（レベル0）は
次の種類がある。

| レコード | 内容                                                                                      |
| -------- | ----------------------------------------------------------------------------------------- |
| `HEAD`   | 形式バージョン、送信元システム、拡張タグ宣言（`SCHMA`）、言語、場所形式、著作権、作成日時 |
| `INDI`   | 個人（名前・性別・イベント・属性・家族リンク・関連人物など）                              |
| `FAM`    | 家族（パートナー2人 `HUSB`/`WIFE`、子 `CHIL`、婚姻等のイベント）                          |
| `SOUR`   | 出典（著者・題名・出版・所蔵機関への参照・引用文）                                        |
| `REPO`   | 所蔵機関（名称・住所・連絡先）                                                            |
| `OBJE`   | メディア（ファイル・形式・題名・切り抜き。GEDZIP では実ファイル同梱）                     |
| `SNOTE`  | 共有ノート（7.0。5.5.1 では `NOTE` レコード）                                             |
| `SUBM`   | 提出者（研究者。名称・住所・連絡先・言語）                                                |
| `TRLR`   | 終端                                                                                      |

個人・家族の下には、ほぼ任意の場所に付けられる共通の下位構造がある:
イベント詳細（`DATE`/`TIME`/`PHRASE`/`PLAC`/`ADDR`/連絡先/`AGNC`/`RELI`/
`CAUS`/`RESN` 公開制限/`SDATE`/`AGE`）、関連人物（`ASSO`+`ROLE`）、
ノート（`NOTE`/`SNOTE`）、出典引用（`SOUR`+`PAGE`/`QUAY` 信頼度など）、
メディア（`OBJE`）、外部ID（`EXID`/`UID`）、作成・変更日時（`CREA`/`CHAN`）。

主な意味構造:

- **名前** `NAME`: 複数可。姓は `/…/` で区切り、部分（`NPFX` 敬称・`GIVN` 名・
  `NICK` 愛称・`SPFX` 姓の接頭辞・`SURN` 姓・`NSFX` 接尾辞）、種別
  （`TYPE`: `BIRTH`/`MAIDEN` 旧姓/`MARRIED`/`AKA`/`IMMIGRANT`/
  `PROFESSIONAL`/`OTHER`）、翻字（`TRAN`+`LANG`。5.5.1 の `ROMN`/`FONE`）
- **性別** `SEX`: `M`/`F`/`X`/`U`
- **個人イベント**: `BIRT` 出生・`DEAT` 死亡・`BURI` 埋葬・`CREM` 火葬・
  `ADOP` 養子縁組・`BAPM`/`CHR` 洗礼・`CENS` 国勢調査・`EMIG`/`IMMI` 移住・
  `NATU` 帰化・`GRAD` 卒業・`RETI` 引退・`WILL` 遺言・`PROB` 検認・
  `EVEN` 汎用（`TYPE` 必須）など。**非イベント** `NO`（「起きなかった」主張）も
- **個人属性**: `OCCU` 職業・`RESI` 居住・`EDUC` 学歴・`TITL` 称号・
  `RELI` 宗教・`NATI` 国籍・`CAST` カースト・`DSCR` 身体特徴・`PROP` 財産・
  `NCHI` 子の数・`IDNO`/`SSN` 識別番号・`FACT` 汎用
- **家族イベント**: `MARR` 婚姻・`ENGA` 婚約・`DIV` 離婚・`DIVF` 離婚申請・
  `ANUL` 婚姻取消・`MARB`/`MARC`/`MARL`/`MARS` 婚姻手続き・`CENS`・`EVEN`
- **家族属性**: `NCHI`・`RESI`・`FACT`
- **親子リンク**: 個人側 `FAMC`（子として属する家族）に `PEDI`
  （`BIRTH` 実子/`ADOPTED` 養子/`FOSTER` 里子/`SEALING`/`OTHER`+`PHRASE`）と
  `STAT`（`CHALLENGED` 異議あり/`DISPROVEN` 否定された）。家族側 `CHIL` の
  並び順は出生順が推奨され、順序自体が意味を持つ
- **日付**: `ABT` 頃・`CAL` 計算・`EST` 推定・`BEF` 以前・`AFT` 以後・
  `BET … AND …` 範囲・`FROM … TO …` 期間、暦（グレゴリオ/ユリウス/
  フランス革命暦/ヘブライ暦/拡張暦）、紀元前（epoch）、`PHRASE` 原文表記、
  `TIME` 時刻。年だけ・年月だけの部分日付も可
- **場所** `PLAC`: カンマ区切りの階層（小→大）、形式宣言 `FORM`、翻字 `TRAN`、
  地図座標 `MAP`（`LATI`/`LONG`）
- **出典引用**: どの主張にも付けられ、`PAGE` 引用箇所・`EVEN`/`ROLE`・
  `DATA`（日付・引用文）・`QUAY` 信頼度（0–3）・ノート・メディアを持つ
- **拡張**: `_` で始まる拡張タグ。7.0 では `HEAD.SCHMA` で URI を宣言する。
  実務の 5.5.1 ファイルにはベンダー独自タグが大量に混ざる
- **5.5.1 特有**: 文字コード（`CHAR`、ANSEL 等）、行継続 `CONC`/`CONT`、
  インラインの `NOTE`/`OBJE`/`SOUR`（値に直接テキスト）、`ASSO` の `RELA`
  自由文、`AFN`/`RFN`/`RIN` 識別子、`SUBN` 提出記録、末日聖徒の儀式
  （`BAPL`/`CONL`/`ENDL`/`SLGC` 等、7.0 にもある）

## 現行記法で表せるもの／表せないもの

| GEDCOM                               | 現行 kakeizu                               | 欠損                                                                                      |
| ------------------------------------ | ------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `INDI` + 主名前                      | `person name=`                             | 名前の部分・種別・複数名・翻字が落ちる                                                    |
| `SEX M/F/U`                          | `gender=male/female/unknown`               | `X`（other に対応付けは可能だが意味がずれる）                                             |
| `BIRT`/`DEAT` の日付                 | `birth=`/`death=`                          | 場所・時刻・`BEF/AFT/BET/CAL/EST`・暦・紀元前・原文表記が落ちる（`~` は `ABT` のみ）      |
| `FAM` + `HUSB`/`WIFE`                | `union a + b`                              | パートナー1人の家族・同性は可。`HUSB`/`WIFE` の区別自体は落ちる（7.0 でも性別推論は禁止） |
| `MARR`/`DIV` の日付                  | `since=`/`until=` + `status`               | 場所・婚約・取消・別居（GEDCOM に直接なし）等の区別が落ちる                               |
| `CHIL` + `PEDI BIRTH/ADOPTED/FOSTER` | `child relation=biological/adopted/foster` | `SEALING`/`OTHER`+原文、`STAT`（異議・否定）、`step` は GEDCOM 側に直接対応なし           |
| 子の並び順                           | `order=`                                   | 表せる                                                                                    |
| 複数の親家族（実親・養親）           | 複数 `child` + `primary=`                  | 表せる（主の指定は GEDCOM にない追加情報）                                                |
| それ以外のイベント・属性全般         | なし                                       | **全部落ちる**                                                                            |
| 出典・引用・所蔵機関                 | なし                                       | **全部落ちる**                                                                            |
| ノート（共有含む）                   | `note=`（表示用1件）                       | 複数・共有・リッチテキスト・言語が落ちる                                                  |
| メディア                             | なし                                       | **全部落ちる**（GEDZIP の実ファイル含む）                                                 |
| 関連人物 `ASSO`（証人・名付け親等）  | なし                                       | **全部落ちる**                                                                            |
| 外部ID・公開制限・作成/変更日時      | なし                                       | 落ちる                                                                                    |
| 提出者・ヘッダ・拡張タグ             | なし                                       | **全部落ちる**                                                                            |

## 欠損なし変換に必要な仕様追加（提案）

### 第1層: 図に関わる意味情報

1. **名前の複数化**: `person` の `name=` は主名として残し、追加の名前は
   `name <personId> text="…" type=maiden given="…" surname="…" reading="…" lang=ja-Hrkt`
   のような繰り返し可能な文にする。姓の区切り・部分・種別・翻字（ふりがなは
   `TRAN`+`LANG ja-Hrkt` に対応）を持てるようにする。
2. **日付文法の拡張**: `~`（頃）に加え、`<` 以前・`>` 以後・`A..B` 範囲・
   `A/B` 期間・計算/推定の区別・暦指定・紀元前・原文表記（`phrase="…"`）を
   表せるようにする。例: `birth=<1900`、`birth=1890..1900`、`birth=cal:1900`。
3. **場所**: `birth-place="…"` 等、または後述の `event` 文に寄せる。
   場所の階層・座標・翻字は属性で持つ。
4. **関係の種別追加**: `relation=sealing|other` + `relation-phrase="…"`、
   `child` に `status=challenged|disproven`。`union` に婚姻以外の
   家族イベント（婚約・取消）を表す手段（第2層の `event` で可）。
5. **性別**: `gender` に `x` を足すか、`other` との対応を仕様で明記する。

### 第2層: 系譜データ全般（汎用の文）

6. **`event` 文**: `event <対象ID> <種別> date=… place=… type="…" cause="…" agency="…" age=…`
   対象は人物・union。種別は GEDCOM のイベントタグに対応する列挙＋
   `other`+`type=`。非イベントは `event … none=true`。
7. **`fact` 文**: 職業・居住・称号などの属性用。`fact <対象ID> <種別> value="…" date=… place=…`
8. **`source` / `repository` / `citation` 文**: 出典レコードと、主張への
   引用（対象は人物・union・event・fact・name 等を ID で指す）。
   引用には `page=`・`quay=`・引用文・日付を持たせる。
9. **`note` 文**: 共有ノートを ID 付きで定義し、`note <対象ID> ref=<noteId>` /
   `note <対象ID> text="…"` で付ける。言語・翻字も。
10. **`media` 文**: ファイル参照（パス/URL・形式・題名・切り抜き）と対象への添付。
    GEDZIP の実ファイル同梱は記法の外（変換ツールの責務）として明記する。
11. **`assoc` 文**: `assoc <人物ID> <相手ID> role=witness|godparent|… phrase="…"`
12. **メタデータ属性**: 各文に共通で `exid=`（外部ID、複数可）・
    `restriction=confidential|locked|privacy`・`created=`・`changed=` を許す。
13. **`submitter` 文と文書メタ**: 提出者、送信元システム、言語、著作権など
    `HEAD` 相当を `meta key="value"` の繰り返しで持つ。

### 第3層: 未知・拡張構造の原文保存（真の欠損なしに必須）

14. **拡張宣言**: `extension _TAG uri="https://…"`（GEDCOM の `SCHMA` 対応）。
15. **原文保存**: 意味を解釈しない構造をそのまま保持する逃げ道。案:
    - 属性形: 任意の文に `x-_TAG="値"` のような拡張属性を許す（単純な値のみ）
    - ブロック形: `raw` 文で GEDCOM の行群を対象 ID にぶら下げて保存する
      （例: `raw <対象ID> "1 _CUSTOM value"` の繰り返し）
      ブロック形があれば、将来の GEDCOM 拡張・ベンダータグも含めて
      「意味は解釈しないが欠損はしない」変換が保証できる。ただし
      「厳格モードのみ・未知はエラー」という現行原則とは衝突するので、
      原文保存は明示的に書かれた場合だけ許す形にする。

### 変換の約束として決めること

- **ID の対応**: GEDCOM の xref（`@I1@`）は kakeizu ID へ写像し、
  元の xref は `exid=` 等で保持しないと往復で変わる。
- **順序**: レコード順・子の並び順・名前の優先順（先頭が主）は意味を持つ。
  文の順序で保持する。
- **双方向リンク**: GEDCOM は `FAM.CHIL` と `INDI.FAMC` の両方に書く。
  kakeizu は `child` 一本なので、書き戻し時に両方を生成する規則を決める。
- **5.5.1 の読み込み**: 文字コード変換、`CONC`/`CONT` の結合、インライン
  `NOTE`/`OBJE`/`SOUR` のレコード化、`RELA`→`ROLE`、`ROMN`/`FONE`→`TRAN`
  など、7.0 への移行規則（gedcom.io の migration guide）に準拠する。
- **変換レポート**: 図だけを目的とする軽い取り込みでは、落とした情報を
  一覧で報告する（黙って落とさない）。

## 逆向き（kakeizu → GEDCOM）の欠損

描画指定は GEDCOM 標準にないため、拡張タグ（例 `_KZNOTATION`）か
ヘッダのノートに退避しないと落ちる: `notation`/`theme`/`writing`/`direction`/
`legend`/`title`（文書題名は `HEAD` ノート可）、`generation` 固定、
`badge`/`emphasis`/`shape=square`/`color`、`primary`、`reading`
（`TRAN`+`LANG ja-Hrkt` へは変換可）、`status=partner/separated/widowed`
（`FAM` に `MARR` がない形は「事実婚か未記録か」区別できない）、
`relation=step`（`PEDI OTHER`+`PHRASE` へ退避）。

## 参考

- FamilySearch GEDCOM Specification 7.0（gedcom.io。現行は 7.0 系の errata 版）
- GEDCOM 5.5.1 仕様（1999 年ドラフト、2019 年に標準として再発行）
- gedcom.io「Migrating v5.5.1 to v7.0」
