// Travel styles shown on the first screen. keywords/types drive AMap POI fallback searches (lib/spots.mjs findSpots).
// Query settings are refined from real AMap results; see 开发记录 for the measurements.
export const STYLES={
  classic:{label:'经典名胜',examples:'灵山大佛、兵马俑、鼋头渚',keywords:'景区',types:'110200|110201|110202'},
  town:{label:'古镇水乡',examples:'乌镇、周庄、平遥古城',keywords:'古镇',types:'110000'},
  nature:{label:'名山看海',examples:'黄山、莫干山、鼓浪屿',keywords:'风景区',types:'110200|110202|110208'},
  temple:{label:'寺庙石窟',examples:'灵隐寺、普陀山、云冈石窟',keywords:'寺',types:'110205|110201|110202'},
  food:{label:'逛吃老街',examples:'潮州古城、扬州东关街、成都宽窄巷子',keywords:'美食街',types:''},
  museum:{label:'博物馆',examples:'南京博物院、苏州博物馆、三星堆',keywords:'博物馆',types:'140100'},
};
export const STYLE_IDS=Object.keys(STYLES);
