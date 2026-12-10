// Round to whole minutes first so 2h59m40s reads 3小时0分, never 2小时60分 (seen live 2026-12-10).
export const duration=s=>{if(s==null)return '未知';const m=Math.round(s/60);return `${m>=60?Math.floor(m/60)+'小时':''}${m%60}分`;};
export const fmtShort=s=>{if(s==null)return '未查到';const m=Math.round(s/60);return m>=60?`${(m/60).toFixed(1).replace(/\.0$/,'')}小时`:`${m}分`;};
