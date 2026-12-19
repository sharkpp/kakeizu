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
    id: "tokugawa",
    label: "徳川幕府の歴代将軍",
    source: `kakeizu 1
title "徳川幕府の歴代将軍"
notation japanese
writing vertical
legend show

# 実父・出身の家（養子で将軍になった人の出自）
person hirotada name="松平広忠" gender=male birth=1526 death=1549 note="安祥松平家"
person yorinobu name="徳川頼宣" gender=male birth=1602 death=1671 note="紀州家（御三家）"
person mitsusada name="徳川光貞" gender=male birth=1627 death=1705 note="紀州家（御三家）"
person tsunashige name="徳川綱重" gender=male birth=1644 death=1678 note="甲府家"
person munetada name="徳川宗尹" gender=male birth=1721 death=1764 note="一橋家（御三卿）"
person harusada name="徳川治済" gender=male birth=1751 death=1827 note="一橋家（御三卿）"
person narishun name="徳川斉順" gender=male birth=1801 death=1846 note="紀州家（御三家）"

# 歴代将軍
person ieyasu name="徳川家康" gender=male birth=1543 death=1616 badge="①" emphasis=true
person hidetada name="徳川秀忠" gender=male birth=1579 death=1632 badge="②" emphasis=true
person iemitsu name="徳川家光" gender=male birth=1604 death=1651 badge="③" emphasis=true
person ietsuna name="徳川家綱" gender=male birth=1641 death=1680 badge="④" emphasis=true
person tsunayoshi name="徳川綱吉" gender=male birth=1646 death=1709 badge="⑤" emphasis=true note="館林家出身"
person ienobu name="徳川家宣" gender=male birth=1662 death=1712 badge="⑥" emphasis=true note="甲府家から養子"
person ietsugu name="徳川家継" gender=male birth=1709 death=1716 badge="⑦" emphasis=true
person yoshimune name="徳川吉宗" gender=male birth=1684 death=1751 badge="⑧" emphasis=true note="紀州家から養子"
person ieshige name="徳川家重" gender=male birth=1712 death=1761 badge="⑨" emphasis=true
person ieharu name="徳川家治" gender=male birth=1737 death=1786 badge="⑩" emphasis=true
person ienari name="徳川家斉" gender=male birth=1773 death=1841 badge="⑪" emphasis=true note="一橋家から養子"
person ieyoshi name="徳川家慶" gender=male birth=1793 death=1853 badge="⑫" emphasis=true
person iesada name="徳川家定" gender=male birth=1824 death=1858 badge="⑬" emphasis=true
person iemochi name="徳川家茂" gender=male birth=1846 death=1866 badge="⑭" emphasis=true note="紀州家から養子"
person yoshinobu name="徳川慶喜" gender=male birth=1837 death=1913 badge="⑮" emphasis=true note="実父斉昭・水戸家"

child ieyasu of hirotada
child hidetada of ieyasu order=1
child yorinobu of ieyasu order=2
child mitsusada of yorinobu
child iemitsu of hidetada
child ietsuna of iemitsu order=1
child tsunashige of iemitsu order=2
child tsunayoshi of iemitsu order=3
child ienobu of tsunayoshi relation=adopted primary=true
child ienobu of tsunashige
child ietsugu of ienobu
child yoshimune of ietsugu relation=adopted primary=true
child yoshimune of mitsusada
child ieshige of yoshimune order=1
child munetada of yoshimune order=2
child harusada of munetada
child ieharu of ieshige
child ienari of ieharu relation=adopted primary=true
child ienari of harusada
child ieyoshi of ienari order=1
child narishun of ienari order=2
child iesada of ieyoshi
child iemochi of iesada relation=adopted primary=true
child iemochi of narishun
child yoshinobu of iemochi relation=adopted primary=true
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
  {
    id: "couple-three-children",
    label: "夫婦と子供三人",
    source: `kakeizu 1
title "夫婦と子供三人"

person father name="父" gender=male birth=1980
person mother name="母" gender=female birth=1982
person first name="長男" gender=male birth=2010
person second name="長女" gender=female birth=2013
person third name="次男" gender=male birth=2016

union father + mother status=married since=2008
child first of father + mother order=1
child second of father + mother order=2
child third of father + mother order=3
`,
  },
  {
    id: "de-facto-marriage",
    label: "事実婚と子供二人",
    source: `kakeizu 1
title "事実婚と子供二人"
notation japanese
legend show

person partner_a name="パートナーA" gender=male birth=1985
person partner_b name="パートナーB" gender=female birth=1987
person first name="長女" gender=female birth=2015
person second name="長男" gender=male birth=2018

# 事実婚は status=partner（日本式表記では一重線）
union partner_a + partner_b status=partner since=2013
child first of partner_a + partner_b order=1
child second of partner_a + partner_b order=2
`,
  },
  {
    id: "adopted-and-biological",
    label: "夫婦と養子と実子",
    source: `kakeizu 1
title "夫婦と養子と実子"
notation japanese
legend show

person father name="父" gender=male birth=1978
person mother name="母" gender=female birth=1980
person adopted name="養子" gender=female birth=2012 note="養子"
person biological name="実子" gender=male birth=2015 note="実子"

union father + mother status=married since=2005
# 養子は二重線、実子は一重線（日本式表記）
child adopted of father + mother relation=adopted order=1
child biological of father + mother relation=biological order=2
`,
  },
  {
    id: "maternal-half-siblings",
    label: "異父兄弟",
    source: `kakeizu 1
title "異父兄弟"
notation japanese
legend show

person father_a name="父A" gender=male birth=1975
person mother name="母" gender=female birth=1978
person father_b name="父B" gender=male birth=1980
person elder name="兄" gender=male birth=2005 note="父Aとの子"
person younger name="弟" gender=male birth=2012 note="父Bとの子"

union first: father_a + mother status=divorced since=2003 until=2008
union second: mother + father_b status=married since=2010
child elder of first
child younger of second
`,
  },
  {
    id: "paternal-half-siblings",
    label: "異母兄弟",
    source: `kakeizu 1
title "異母兄弟"
notation japanese
legend show

person mother_a name="母A" gender=female birth=1978
person father name="父" gender=male birth=1975
person mother_b name="母B" gender=female birth=1982
person elder name="姉" gender=female birth=2005 note="母Aとの子"
person younger name="妹" gender=female birth=2013 note="母Bとの子"

union first: father + mother_a status=divorced since=2003 until=2009
union second: father + mother_b status=married since=2011
child elder of first
child younger of second
`,
  },
  {
    id: "sengoku-timeline",
    label: "戦国人物年表（横）",
    source: `kakeizu 1
title "戦国人物年表"
mode timeline
direction left-right

person nobunaga name="織田信長" gender=male birth=1534 death=1582
person hideyoshi name="豊臣秀吉" gender=male birth=1536 death=1598
person mitsuhide name="明智光秀" gender=male birth=1528 death=1582
person yoshiaki name="足利義昭" gender=male birth=1537 death=1597
person ieyasu name="徳川家康" gender=male birth=1543 death=1616
person yukimura name="真田幸村" gender=male birth=1567 death=1615
`,
  },
  {
    id: "ancient-timeline",
    label: "古代人物年表（縦・紀元前）",
    source: `kakeizu 1
title "古代人物年表"
mode timeline
direction top-down
writing vertical

person hatshepsut name="ハトシェプスト" gender=female birth=~-1507 death=~-1458
person thutmose name="トトメス3世" gender=male birth=~-1479 death=~-1425
person akhenaten name="アクエンアテン" gender=male birth=~-1380 death=~-1336
person tutankhamun name="ツタンカーメン" gender=male birth=~-1341 death=~-1323
person ramses name="ラムセス2世" gender=male birth=~-1303 death=~-1213
`,
  },
];
