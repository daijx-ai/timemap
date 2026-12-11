// The stuck "找找能去哪 / 再推一批" button at the bottom of the conditions panel: once the panel is scrolled, nothing
// that scrolled past may show between the button and the panel's bottom edge (Gemini review 2026-12-11: 16–18px of the
// hour buttons showed through on every size).
// Usage: node test/e2e/sticky.mjs [url] — no API quota is spent.
import zlib from 'node:zlib';
import {SIZES,launch,mockApi} from './harness.mjs';
// Hit-testing passes through a box-shadow, so the gap is judged by its pixels: a PNG screenshot, decoded here.
function pixels(png){
  let i=8,w=0,h=0,type=0;const idat=[];
  while(i<png.length){const len=png.readUInt32BE(i),kind=png.toString('ascii',i+4,i+8),data=png.subarray(i+8,i+8+len);
    if(kind==='IHDR'){w=data.readUInt32BE(0);h=data.readUInt32BE(4);type=data[9];}else if(kind==='IDAT')idat.push(data);i+=12+len;}
  const bpp=type===6?4:3,raw=zlib.inflateSync(Buffer.concat(idat)),out=Buffer.alloc(w*h*bpp),row=w*bpp;
  for(let y=0;y<h;y++){const f=raw[y*(row+1)],src=raw.subarray(y*(row+1)+1,(y+1)*(row+1));
    for(let x=0;x<row;x++){const a=x>=bpp?out[y*row+x-bpp]:0,b=y?out[(y-1)*row+x]:0,c=x>=bpp&&y?out[(y-1)*row+x-bpp]:0;
      const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);
      out[y*row+x]=(src[x]+[0,a,b,(a+b)>>1,pa<=pb&&pa<=pc?a:pb<=pc?b:c][f])&255;}}
  return {w,h,bpp,out};
}
const base=(process.argv[2]||'http://127.0.0.1:4317').replace(/\/$/,'');
const failures=[];let checked=0;
for(const size of SIZES){
  const {page,close}=await launch(size);
  try{
    await mockApi(page,'s6');await page.goto(base);await page.waitForTimeout(800);
    const r=await page.evaluate(()=>{
      const pl=document.querySelector('#planner'),cta=document.querySelector('.ask-cta');
      if(!pl||!cta||getComputedStyle(pl).display==='none'||pl.scrollHeight<=pl.clientHeight+20)return null;
      // Halfway, so the button is stuck with content still below it (scrolled to the end it sits in place, above 已经想好去哪).
      pl.scrollTop=Math.min(200,(pl.scrollHeight-pl.clientHeight)/2);const a=cta.getBoundingClientRect(),b=pl.getBoundingClientRect();
      return {x:Math.round(a.left)+2,y:Math.ceil(a.bottom)+1,w:Math.round(a.width)-4,h:Math.floor(b.bottom-a.bottom)-2};});
    if(r&&r.h>2){
      checked++;await page.waitForTimeout(200);
      const {w,h,bpp,out}=pixels(await page.screenshot({type:'png',clip:{x:r.x,y:r.y,width:r.w,height:r.h}}));
      let dark=0;for(let k=0;k<w*h;k++){const o=k*bpp;if(out[o]<235||out[o+1]<235||out[o+2]<235)dark++;}
      if(dark>w*h*0.01)failures.push(`${size.name} ${size.w}×${size.h}：按钮下 ${r.h+2}px 的空隙里有 ${dark} 个非白像素（滚过的选项露出来了）`);
    }
  }catch(e){failures.push(`${size.name}：${String(e.message).split('\n')[0]}`);}
  finally{await close();}
}
for(const f of failures)console.log('✗ '+f);
console.log(failures.length?`吸底按钮检查失败 ${failures.length} 条`:`吸底按钮检查全部通过：${checked} 种可滚动的尺寸`);
process.exit(failures.length?1:0);
