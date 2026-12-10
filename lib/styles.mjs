// Travel styles on the first screen. `examples` describe the style in words only: fixed place names led to
// "Hangzhou -> Terracotta Army" style suggestions (user feedback 2026-12-10); place examples are chosen per origin in the page.
// keywords/types/must drive the AMap fallback search (lib/spots.mjs findSpots).
// Settings measured 2026-12-10 in 无锡/嘉兴/杭州/黄山/大同/乐山 (see 开发记录): `must` filters out unrelated places
// AMap pads results with; town works best with the whole 110000 category.
export const STYLES={
  classic:{label:'经典名胜',examples:'5A 地标、世界遗产、名人名胜',keywords:'景区',types:'110201|110202'},
  town:{label:'古镇水乡',examples:'江南水乡、古城古村、老街',keywords:'古镇',types:'110000',must:/古镇|古村|古城|老街|水乡|历史文化街区|古街/},
  nature:{label:'名山看海',examples:'名山、湖泊、海岛海滨',keywords:'山',types:'110201|110202|110203',must:/名山丘陵|自然风光|湖泊河流|森林公园|森林草原|大峡谷|湿地公园|海滨|海滩|瀑布|溶洞|山|湖|峡|谷|海|岛|瀑|洞|森林|湿地|草原/},
  temple:{label:'寺庙石窟',examples:'千年古寺、佛教名山、石窟',keywords:'寺',types:'110201|110202|110205',must:/寺|庙|禅|佛|石窟|道观|宫|庵/},
  food:{label:'逛吃老街',examples:'历史街区、地道小吃、老街夜市',keywords:'历史文化街区',types:'110000|061000|061001',must:/街|巷|坊|古城|老街|历史文化/},
  museum:{label:'博物馆',examples:'省级博物馆、考古遗址、美术馆',keywords:'博物馆',types:'140100',must:/博物/},
};
export const STYLE_IDS=Object.keys(STYLES);
