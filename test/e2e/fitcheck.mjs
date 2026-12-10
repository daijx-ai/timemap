// Fails if anything inside the planner is wider than the planner or sticks out of its step box.
export const fitCheck=`(()=>{const pl=document.querySelector('#planner');if(!pl||!pl.offsetParent)return [];const pr=pl.getBoundingClientRect();const bad=[];
if(pl.scrollWidth>pl.clientWidth+1)bad.push('planner scrollWidth '+pl.scrollWidth+'>'+pl.clientWidth);
for(const step of pl.querySelectorAll('.step,.manual')){const sr=step.getBoundingClientRect();if(sr.right>pr.right+1)bad.push((step.id||step.className)+' right '+Math.round(sr.right)+'>'+Math.round(pr.right));
 for(const el of step.querySelectorAll('button,input,textarea,.seg,.tags,.origin-chosen')){if(!el.offsetParent)continue;const r=el.getBoundingClientRect();if(r.right>sr.right+1)bad.push((el.id||el.textContent.trim().slice(0,8)||el.className)+' overflows '+(step.id||'step'));}}
return bad;})()`;
