export interface Sample {
  id: string;
  label: string;
  source: string;
}

export const SAMPLES: Sample[] = [
  {
    id: "yamada",
    label: "山田家（4世代）",
    source: `kakeizu 1
title "山田家"
direction top-down
theme default

person genzo  name="山田 源蔵" gender=male   birth=1925 death=1998
person fumi   name="山田 フミ" gender=female birth=1928 death=2015
person taro   name="山田 太郎" gender=male   birth=1950-04-01 death=2020-01-02
person hanako name="山田 花子" gender=female birth=1952
person jiro   name="山田 次郎" gender=male   birth=1955
person ichiro name="山田 一郎" gender=male   birth=1978
person yuki   name="山田 雪"   gender=female birth=1980
person sora   name="山田 空"   gender=other  birth=2005
person umi    name="山田 海"   gender=female birth=2008

union genzo + fumi since=1948
union taro + hanako since=1975
union ichiro + yuki since=2003

child taro of genzo + fumi order=1
child jiro of genzo + fumi order=2
child ichiro of taro + hanako
child sora of ichiro + yuki order=1
child umi of ichiro + yuki order=2
`,
  },
  {
    id: "shotoku",
    label: "聖徳太子の系図（日本式表記）",
    source: `kakeizu 1
title "聖徳太子の系図"
notation japanese
writing vertical
theme monochrome

# 天皇は emphasis + badge（丸数字）、妃は shape=square で無名の小四角
# 欽明は generation=0 で最上段に固定（妃は蘇我稲目の子なので1段下）
person iname      name="蘇我稲目" reading="そがのいなめ" gender=male
person umako      name="馬子" reading="うまこ" gender=male
person kitashihime name="蘇我堅塩媛" gender=female shape=square
person oane       name="蘇我小姉君" gender=female shape=square
person ishihime   name="石姫" gender=female shape=square
person kinmei     name="欽明" reading="きんめい" gender=male emphasis=true badge="①" generation=0
person bidatsu    name="敏達" reading="びだつ" gender=male emphasis=true badge="②"
person yomei      name="用明" reading="ようめい" gender=male emphasis=true badge="③"
person sushun     name="崇峻" reading="すしゅん" gender=male emphasis=true badge="④"
person suiko      name="推古" reading="すいこ" gender=female emphasis=true badge="⑤" note="（女帝）"
person hashihito  name="穴穂部間人皇女" gender=female shape=square
person shotoku    name="聖徳太子" reading="しょうとくたいし" gender=male
person tojiko     name="刀自古郎女" gender=female shape=square
person emishi     name="蝦夷" reading="えみし" gender=male
person iruka      name="入鹿" reading="いるか" gender=male
person yamashiro  name="山背大兄王" reading="やましろのおおえのおう" gender=male

union kitashihime + kinmei
union oane + kinmei
union ishihime + kinmei
union suiko + bidatsu
union hashihito + yomei
union tojiko + shotoku

child umako of iname
child kitashihime of iname
child oane of iname
child yomei of kitashihime + kinmei
child suiko of kitashihime + kinmei
child sushun of oane + kinmei
child hashihito of oane + kinmei
child bidatsu of ishihime + kinmei
child shotoku of hashihito + yomei
child emishi of umako
child tojiko of umako
child iruka of emishi
child yamashiro of tojiko + shotoku
`,
  },
  {
    id: "remarriage",
    label: "再婚・養子・単親",
    source: `kakeizu 1
title "再婚と養子縁組の例"
theme warm

person ken   name="佐藤 健"   gender=male   birth=1970
person ai    name="佐藤 愛"   gender=female birth=1972
person mai   name="佐藤 舞"   gender=female birth=1975
person ren   name="佐藤 蓮"   gender=male   birth=1998
person hana  name="佐藤 花"   gender=female birth=2005
person daiki name="高橋 大輝" gender=male   birth=2001 note="養子"

# 同じ2人の union が複数あるので ID で参照する
union first: ken + ai status=divorced since=1995 until=2002
union second: ken + mai status=married since=2003

child ren of first
child hana of second
child daiki of second relation=adopted
# 単親（親1人だけ）も書ける
person solo name="単親の例" gender=female birth=2010
child solo of mai
`,
  },
  {
    id: "left-right",
    label: "左から右・色指定・頃の日付",
    source: `kakeizu 1
title "横向きの例"
direction left-right
theme cool

person founder name="創業者" gender=male birth=~1900 death=~1970 color=#b8860b note="初代"
person wife    name="妻" gender=female birth=unknown
person son     name="二代目" gender=male birth=1930
person daughter name="長女" gender=female birth=1933

union founder + wife status=unknown
child son of founder + wife order=1
child daughter of founder + wife order=2
`,
  },
];
