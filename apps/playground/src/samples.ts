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
