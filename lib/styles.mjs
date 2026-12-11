// Travel styles on the first screen. `examples` describe the style in words only: fixed place names led to
// "Hangzhou -> Terracotta Army" style suggestions (user feedback 2026-12-10); place examples are chosen per origin in the page.
// keywords/types/must drive the AMap fallback search (lib/spots.mjs findSpots).
// Settings measured 2026-12-10 in 无锡/嘉兴/杭州/黄山/大同/乐山 (see 开发记录): `must` filters out unrelated places
// AMap pads results with; town works best with the whole 110000 category.
export const STYLES={
  classic:{label:'经典名胜',examples:'5A 地标、世界遗产、名人名胜',keywords:'景区',types:'110201|110202'},
  town:{label:'古镇水乡',examples:'江南水乡、古城古村',keywords:'古镇',types:'110000',must:/古镇|古村|古城|老街|水乡|历史文化街区|古街/},
  nature:{label:'名山看海',examples:'名山、湖泊、海岛海滨',keywords:'山',types:'110201|110202|110203',must:/名山丘陵|自然风光|湖泊河流|森林公园|森林草原|大峡谷|湿地公园|海滨|海滩|瀑布|溶洞|山|湖|峡|谷|海|岛|瀑|洞|森林|湿地|草原/},
  temple:{label:'寺庙石窟',examples:'千年古寺、佛教名山、石窟',keywords:'寺',types:'110201|110202|110205',must:/寺|庙|禅|佛|石窟|洞|摩崖|造像|道观|宫|庵/},
  food:{label:'逛吃老街',examples:'历史街区、地道小吃、老街夜市',keywords:'历史文化街区',types:'110000|061000|061001',must:/街|巷|坊|里|夜市|老街|历史文化街区/},
  museum:{label:'博物馆',examples:'省级博物馆、考古遗址、美术馆',keywords:'博物馆',types:'140100',must:/博物/},
};
// Hard category checks apply only to museum, temple and food; other styles use the AI quota.
const text=spot=>[spot.name,...(spot.tags||[])].join(' ');
for(const [id,config] of Object.entries(STYLES)) {
  config.accept=(spot,aiStyle,selected=[])=>{
    const code=String(spot.typecode||''),name=spot.name||'';
    if(id==='museum')return code.startsWith('1401')||/博物|遗址/.test(name);
    if(id==='temple')return !code.startsWith('1401')&&(code==='110205'||/寺|庙|禅|佛|石窟|石刻|摩崖|造像|洞|道观|宫|庵|佛教|名山/.test(text(spot)));
    // A street, lane, market or old quarter, by AMap's shopping-street category or the name and tags: the AI's own
    // label is not evidence (Codex recheck 2026-12-11: 八达岭长城 passed as food). Old towns only with 古镇水乡 chosen.
    if(id==='food')return (code.startsWith('0610')||config.must.test(text(spot))||/古城|古镇|古村|美食|小吃|夜市|集市|市集|胡同/.test(text(spot)))&&(selected.includes('town')||!/古镇|古村/.test(name));
    return true;
  };
}
export const STYLE_IDS=Object.keys(STYLES);
