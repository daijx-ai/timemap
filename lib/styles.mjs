// Travel styles on the first screen. keywords/types/must drive the AMap fallback search (lib/spots.mjs findSpots).
// Settings measured 2026-12-10 in 无锡/嘉兴/杭州/黄山/大同/乐山 (see 开发记录): `must` filters out unrelated places
// AMap pads results with; town works best with the whole 110000 category.
export const STYLES={
  classic:{label:'经典名胜',examples:'灵山大佛、兵马俑、鼋头渚',keywords:'景区',types:'110201|110202'},
  town:{label:'古镇水乡',examples:'乌镇、周庄、平遥古城',keywords:'古镇',types:'110000',must:/古镇|古村|古城|老街|水乡|历史文化街区|古街/},
  nature:{label:'名山看海',examples:'黄山、莫干山、鼓浪屿',keywords:'山',types:'110201|110202|110203',must:/名山丘陵|自然风光|湖泊河流|森林公园|森林草原|大峡谷|湿地公园|海滨|海滩|瀑布|溶洞|山|湖|峡|谷|海|岛|瀑|洞|森林|湿地|草原/},
  temple:{label:'寺庙石窟',examples:'灵隐寺、普陀山、云冈石窟',keywords:'寺',types:'110201|110202|110205',must:/寺|庙|禅|佛|石窟|道观|宫|庵/},
  food:{label:'逛吃老街',examples:'屯溪老街、东关街、宽窄巷子',keywords:'历史文化街区',types:'110000|061000|061001',must:/街|巷|坊|古城|老街|历史文化/},
  museum:{label:'博物馆',examples:'南京博物院、苏州博物馆、三星堆',keywords:'博物馆',types:'140100',must:/博物/},
};
export const STYLE_IDS=Object.keys(STYLES);
