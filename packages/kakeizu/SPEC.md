# Kakeizu 記述言語仕様

バージョン: **1**（文書先頭の `kakeizu 1` がこの仕様への準拠を宣言する）

この文書は、家系図をテキストで記述する言語の文法・意味規則・診断（エラー／警告）・
レイアウトと描画の約束を定める規範仕様である。実装（`kakeizu` ライブラリ）はこの仕様に
従い、仕様にない構文・属性・値を黙って受け入れてはならない（厳格モードのみ。
寛容モードは存在しない）。

## 1. 設計原則

1. **1行1文**。行が文の単位であり、行をまたぐ構文はない。差分が読みやすく、
   エラー位置（行・列）が常に特定できる。
2. **IDで参照する**。人物・婚姻（union）は ASCII の ID で参照し、表示名は属性に持つ。
   同姓同名・改名・日本語名に影響されない。
3. **関係は一級市民**。夫婦関係は `union`、親子関係は `child` として明示する。
   兄弟姉妹は「同じ union の子」として導出され、直接は書かない。
4. **未知のものはエラー**。未知の文・属性・列挙値は、将来の拡張との衝突を避けるため
   エラーにする。拡張は仕様バージョンを上げて行う。
5. **決定的**。同じ入力と同じオプションからは、バイト単位で同一の SVG が得られる。
   乱数・現在時刻・環境に依存しない。

## 2. 字句規則

- 文書は UTF-8 テキスト。改行は LF / CRLF のどちらでもよい。
- 空行は無視する。行頭・行末の空白（スペース・タブ）は無視する。
- `#` はコメント開始。ただし二重引用符文字列の中ではコメントにならない。
  コメントは行末まで。`#` の直前に空白がない場合もコメントになる
  （例: `person a # 備考`）。属性値の色指定 `#rrggbb` は `color=#aabbcc` のように
  `=` の直後に書く場合に限りコメントとみなさない。
- **ID**: `[A-Za-z_][A-Za-z0-9_-]*`。大文字小文字を区別する。
  予約語（`kakeizu`, `title`, `direction`, `theme`, `notation`, `writing`,
  `legend`, `person`, `union`, `child`, `of`, `name`, `gender`, `birth`,
  `death`, `note`, `color`, `reading`, `badge`, `emphasis`, `shape`,
  `status`, `since`, `until`, `relation`, `order`, `primary`, `generation`）は ID に使えない。
- **文字列**: 二重引用符で囲む。使えるエスケープは `\"`, `\\`, `\n` のみ。
  それ以外の `\x` はエラー（E016）。文字列中に生の改行は書けない。
- **属性**: `キー=値`。`=` の前後に空白を入れない。値は文字列か、空白を含まない
  裸のトークン（`[^\s#]+`、ただし色指定は上記例外）。同じ文で同じキーを
  2回書くのはエラー（E008）。
- **日付**: `[~]YYYY[-MM[-DD]]`。`~` は「頃（circa）」を表す。
  `YYYY` は4桁（0001–9999）、`MM` は01–12、`DD` はその月の実在する日。
  精度は年・年月・年月日の3段階。`unknown` という裸トークンも日付として書ける
  （不明であることを明示する。省略とは描画上同じだが、意味として区別する）。

## 3. 文法（EBNF）

```ebnf
document    = { blank | comment } , header , { line } ;
header      = "kakeizu" , ws , version ;              (* 最初の意味のある行 *)
version     = "1" ;
line        = blank | comment | statement ;
statement   = title | direction | theme | notation | writing | legend
            | person | union | child ;
title       = "title" , ws , string ;
direction   = "direction" , ws , ( "top-down" | "bottom-up"
                                 | "left-right" | "right-left" ) ;
theme       = "theme" , ws , ( "default" | "monochrome" | "warm" | "cool" ) ;
notation    = "notation" , ws , ( "standard" | "japanese"
                                | "japanese-dotted" ) ;
writing     = "writing" , ws , ( "horizontal" | "vertical" ) ;
legend      = "legend" , ws , ( "show" | "hide" ) ;
person      = "person" , ws , id , { ws , attribute } ;
union       = "union" , ws , [ id , ":" , ws ] , id , ws , "+" , ws , id ,
              { ws , attribute } ;
child       = "child" , ws , id , ws , "of" , ws ,
              ( id , [ ws , "+" , ws , id ] ) , { ws , attribute } ;
attribute   = key , "=" , ( string | bare-token ) ;
```

- ヘッダは最初の意味のある行でなければならない。欠落・形式不正は E001、
  未対応バージョンは E002。
- `title` / `direction` / `theme` / `notation` / `writing` / `legend` は
  文書中に各1回まで（2回目は E011）。既定値は `direction top-down`、
  `theme default`、`notation standard`、`writing horizontal`、`legend hide`。
  位置はヘッダ以降どこでもよい。
- 文のキーワード以外で始まる行は E003。

### 3.1 `person` の属性

| キー       | 値                                                                  | 既定値      |
| ---------- | ------------------------------------------------------------------- | ----------- |
| `name`     | 文字列（表示名）                                                    | ID そのもの |
| `gender`   | `male` / `female` / `other` / `unknown`                             | `unknown`   |
| `birth`    | 日付                                                                | なし        |
| `death`    | 日付                                                                | なし        |
| `note`     | 文字列（名前の下に小さく表示）                                      | なし        |
| `color`    | `#rrggbb`（枠・アクセント色の上書き）                               | テーマ色    |
| `reading`  | 文字列（ふりがな。縦書きでは名前の右、横書きでは名前の下）          | なし        |
| `badge`    | 文字列（箱の左上に小さく表示。例: `"①"`）                           | なし        |
| `emphasis` | `true` / `false`（背景色で強調。天皇・当主など）                    | `false`     |
| `shape`    | `box` / `square`（`square` は無名の小四角。名前はツールチップのみ） | `box`       |

### 3.2 `union` の属性

| キー     | 値                                                                       | 既定値    |
| -------- | ------------------------------------------------------------------------ | --------- |
| `status` | `married` / `partner` / `divorced` / `separated` / `widowed` / `unknown` | `married` |
| `since`  | 日付（婚姻・関係開始）                                                   | なし      |
| `until`  | 日付（離婚・関係終了）                                                   | なし      |
| `note`   | 文字列                                                                   | なし      |

`union u1: a + b` のように ID を付けると、`child c of u1` で参照できる。
ID を付けない union は、同じ2人の組み合わせが一意な場合に限り
`child c of a + b` で参照できる（暗黙参照）。同じ2人の union が複数ある
（離婚して再婚など）場合は ID 必須で、暗黙参照はエラー（E007）になる。

### 3.3 `child` の属性

| キー       | 値                                                         | 既定値       |
| ---------- | ---------------------------------------------------------- | ------------ |
| `relation` | `biological` / `adopted` / `step` / `foster` / `unknown`   | `biological` |
| `order`    | 正の整数（兄弟姉妹内の並び順。小さいほど先）               | なし         |
| `primary`  | `true` / `false`（複数の親リンクがあるとき配置の主にする） | なし         |

`child c of a` のように親1人だけも書ける（単親）。この場合、内部的には
パートナー不在の暗黙 union が作られる。

## 4. 意味規則

1. **ID の一意性**: 人物 ID と union ID は同じ名前空間で一意（重複は E006）。
2. **参照の解決**: 参照先が存在しない場合は E007。`child` の親側に人物でない
   ID（union ID）を単独で書いた場合はその union を指す。`+` で結ぶ場合は
   両方とも人物 ID でなければならない。
3. **自己関係の禁止**: `union a + a` は E012。自分が自分の祖先になる
   親子関係の循環は E013。
4. **日付の整合**: `death` が `birth` より確実に前なら E015。
   `until` が `since` より確実に前なら E015。
   精度が粗く前後が確定しない場合はエラーにしない。
5. **重複する親子リンク**: 同じ子を同じ union の子として2回書くのは E017。
   異なる union の子として複数回書くことは許す（実親と養親など）。
   レイアウト上の主たる親は「`primary=true` のリンク、なければ最初の
   `biological`、なければ最初のリンク」で、
   それ以外は補助線として描く（W004 で知らせる）。
6. **人物が1人もいない**文書は E018。
7. **警告**（描画は継続する）:
   - W001: パートナー同士の世代が親子関係から導かれる世代と食い違う
     （いとこ婚など）。レイアウトでは深い方に合わせる。
   - W002: `biological` の子について、親の出生年と子の出生年から計算した
     親の年齢が12歳未満または80歳超（年精度以上で確定する場合のみ）。
   - W004: 子に複数の親リンクがある（上記5）。

## 5. 診断

診断は `{ severity, code, message, line, column, endColumn }` の形で返す。
`line` / `column` は1始まり。パーサは行単位で回復し、可能な限り複数の
診断を集めて返す。エラーが1件でもあれば描画結果は返さない
（部分的に壊れた図を黙って描かない）。

| コード | 意味                                   |
| ------ | -------------------------------------- |
| E001   | ヘッダ欠落・形式不正                   |
| E002   | 未対応の仕様バージョン                 |
| E003   | 未知の文                               |
| E004   | 構文エラー（期待したトークンがない等） |
| E005   | 不正な ID                              |
| E006   | ID 重複                                |
| E007   | 未知の参照／曖昧な暗黙参照             |
| E008   | 属性の重複                             |
| E009   | 未知の属性                             |
| E010   | 属性値が不正（列挙・日付・数値・色）   |
| E011   | `title`/`direction`/`theme` の重複     |
| E012   | 自分自身との union                     |
| E013   | 祖先循環                               |
| E014   | （予約）                               |
| E015   | 日付の前後関係が不正                   |
| E016   | 文字列の未終端・不正なエスケープ       |
| E017   | 同じ union への重複した child          |
| E018   | 人物が1人もいない                      |
| W001   | 世代の食い違い                         |
| W002   | 親子の年齢差が不自然                   |
| W004   | 複数の親リンク（主たる親で配置）       |

## 6. レイアウトの約束

- 世代は親子関係の最長路で決める。パートナーは同じ世代に置く（W001 の場合は深い方）。
  `generation=N` を付けた人物はその世代に固定され、他の人物がその周りで
  調整される。固定で空いた世代の行は空白として残る。パートナーが
  別世代になる場合、婚姻線は斜線ではなく直角に折って結び、子への線は
  子側の横線部分から下ろす。
- 配置は狭さより線の直線さを優先する。線が曲がって戻る形になる場合は、
  迂回させるのではなく人物のブロック全体をずらして真っ直ぐにする。
- 婚姻関係の2人はなるべく横に並べる（同じ世代で隣同士、間に無関係な
  人を入れない）。`generation` で固定した人の配偶者は、図内に親が
  いなければ同じ世代に引かれる。親が子の集団の中心に来ることを、決定的な
  ヒューリスティクス（重心法の反復）で目指す。交差の最小化は保証しない。
- 配置は複数の戦略（重心法の結果、その鏡像、宣言順、逆宣言順、重心順）
  を候補として生成し、交差（またぎ）・箱を通る線・箱の重なり・曲がり
  （回り込み）・線長・全体の幅・親の中心寄せを重み付けしたスコアで
  最良のものを採用する。各候補は実際の線形状でスコアを測る局所探索
  （同一世代内のブロック入替・並び替え・連続シフト）で調整する。
  子への幹は婚姻線上のどこからでも落とせるものとして、子供の中心寄りに
  置く。ただし単独の親からの幹は、その人物の中心からずらさず真下に
  落とす。交差を避けるため人物の枠が伸びることがある（世代の違う
  配偶者の枠が婚姻線まで伸びる等）。兄弟順の向きは硬い制約として守る。
  交差ゼロは保証しない（複雑な家系では避けられない交差が残る）。
- 兄弟姉妹の並びは `order` → 出生順 → 宣言順で、向きは書き方で固定する。
  横書きでは年長が左、縦書きでは年長が右に来る（縦書きの右から左への
  読み順に合わせる）。
- 接続されていない家系（連結成分）は横に並べる。
- `direction` は世代の進む向き。`bottom-up` は上下反転、`left-right` /
  `right-left` は世代軸と横軸の入れ替えで実現する。
- 人物の箱の大きさは `writing` と `shape` で変わる。縦書きは名前（と
  ふりがな）の長さに合わせた細長い箱、`shape=square` は小四角になる。
  世代の行の高さは、その行で最も高い箱に合わせる。
- 兄弟姉妹のバス（横線）は、別の union のバスと重なって「全員同じ親」に
  読めないよう、世代間の隙間の中で高さをずらす。

## 7. 描画の約束

- 出力は単一の SVG 文字列。外部リソース（画像・フォント・スクリプト）を
  一切参照しない。テキストは必ずエスケープする。
- 人物は角丸矩形。`gender` でアクセント色が変わる（テーマ依存）。
  名前、次行に生没年（`1950–2020`、`~1950–` のように精度・頃を保つ）、
  `note` があればさらに次行。`emphasis=true` は背景色で強調し、`badge` は
  箱の左上に表示する。`shape=square` は名前を出さない小四角で描き
  （日本の系図で無名の配偶者を表す慣習）、名前はツールチップに残す。
- `writing vertical` では名前を縦書きにし、`reading`（ふりがな）を名前の
  右に小さく添える。`note` は名前の下に続けて縦書きする。
- 線の表記は `notation` で切り替える。親子線は union の中点から下ろし、
  兄弟姉妹の上を通る横線（バス）から各子へ落とす直交線で、線同士が
  交差する箇所は（子線×婚姻線、子線×バス、二重線同士など）すべて
  小さな半円で跳び越して、接続と誤読させない。同じ union の線同士の
  接続点・重なりは対象外。バスは兄弟姉妹の中で最も浅い世代の子の
  上に置く（パートナーに引き上げられた子がいても、浅い子を素通り
  する線にしない）。

  | 関係                        | `standard` | `japanese`（二重線式） | `japanese-dotted`（点線式） |
  | --------------------------- | ---------- | ---------------------- | --------------------------- |
  | 婚姻（`married`/`widowed`） | 実線       | **二重線**             | 点線                        |
  | パートナー（`partner`）     | 実線       | 実線                   | 点線                        |
  | 離婚（`divorced`）          | 破線       | 二重線＋×印            | 点線＋×印                   |
  | 別居（`separated`）         | 破線       | 二重の破線             | 点線                        |
  | 実子（`biological`）        | 実線       | 実線                   | 実線                        |
  | 養子（`adopted`）           | 破線       | **二重線**             | 点線                        |
  | 継子（`step`）              | 点線       | 点線                   | 破線                        |
  | 里子（`foster`）            | 一点鎖線   | 一点鎖線               | 一点鎖線                    |
  | 不明（`unknown`）           | 点線       | 点線                   | 点線                        |

  `japanese` は手書き家系図や皇室系図で広く使われる「婚姻は二重線（＝）、
  養子は二重線（‖）、実子は一重線」の慣習、`japanese-dotted` は氏族系図で
  よく見る「実線は実子、点線（縦）は養子、点線（横）は婚姻」の慣習に対応する。

- `legend show` で図の下部に線種の凡例を描く。
- SVG には `role="img"` と `<title>` / `<desc>` を付け、各人物グループに
  `data-person-id` を付ける（利用側のハイライト等に使える）。

## 8. バージョン管理と互換性

- 仕様の破壊的変更・構文追加はバージョン番号を上げる。バージョン1の文書は
  将来の実装でも読めなければならない。ただしライブラリが 1.0 に達するまでは
  仕様バージョン1は草案として扱い、ディレクティブ・属性の追加を許す
  （既存文書の意味は変えない）。
- ライブラリの API バージョン（semver）と仕様バージョンは別物である。

## 9. 例

```kakeizu
kakeizu 1
title "山田家"
direction top-down
theme default

person taro   name="山田 太郎" gender=male   birth=1950-04-01 death=2020-01-02
person hanako name="山田 花子" gender=female birth=1952
person ichiro name="山田 一郎" gender=male   birth=1978
person yuki   name="山田 雪"   gender=female birth=1980
person sora   name="山田 空"   gender=other  birth=2005

union taro + hanako status=married since=1975
union ichiro + yuki status=married since=2003

child ichiro of taro + hanako order=1
child sora of ichiro + yuki
```

日本式表記（縦書き・二重線・無名の配偶者は小四角）の例:

```kakeizu
kakeizu 1
title "聖徳太子の系図"
notation japanese
writing vertical
theme monochrome

person kinmei    name="欽明" reading="きんめい" gender=male emphasis=true badge="①"
person oane      name="蘇我小姉君" gender=female shape=square
person sushun    name="崇峻" reading="すしゅん" gender=male emphasis=true badge="④"
person hashihito name="穴穂部間人皇女" gender=female shape=square

union oane + kinmei
child sushun of oane + kinmei
child hashihito of oane + kinmei
```
