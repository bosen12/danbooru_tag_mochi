// 偏好卡牌托盤的補位（hand.js 的 FLIP）：牌多到要左右捲時，出一張、回來一張，
// 留下來的牌不能先跳一下再滑（以前整排中心挪半張：電腦 71px、手機 43px），
// 只有真的換了位置的牌在動、離空格近的先動；捲到最右邊出牌，右邊不動、左邊靠過來。
// 另外兩件（2026-12-24）：牌很多時打開托盤只演看得到的；矮畫面（手機橫放）托盤不蓋頂欄、不推走廢字簍。
// 拿某一版的 hand.js、card.css、styles.css 對照：BASELINE=HEAD node scripts/test_hand_reflow_browser.mjs
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import {homedir} from 'node:os';
import {execFileSync} from 'node:child_process';
const require=createRequire(import.meta.url);
const {chromium}=(()=>{
  for(const p of [process.env.PLAYWRIGHT_MODULE,'playwright',resolve(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright')].filter(Boolean)){try{return require(p);}catch{}}
  throw new Error('Install Playwright or set PLAYWRIGHT_MODULE');
})();
const root=resolve(import.meta.dirname,'..');
const front=existsSync(resolve(root,'web6/hand.js'))?'web6':'web';
const server=createServer(async(req,res)=>{
  const u=new URL(req.url,'http://localhost');
  if(process.env.BASELINE&&/\/(hand\.js|card\.css|styles\.css)$/.test(u.pathname)){
    res.setHeader('Content-Type',u.pathname.endsWith('.js')?'text/javascript':'text/css');
    res.end(execFileSync('git',['show',`${process.env.BASELINE}:${front}/${u.pathname.split('/').pop()}`],{cwd:root,maxBuffer:2**24}));
    return;
  }
  if(u.pathname==='/fixture'){
    res.setHeader('Content-Type','text/html; charset=utf-8');
    // room：墨池的頂欄、抽牌列、廢字簍也在（矮畫面那幾條量它們有沒有互相擋到）。
    const room=u.searchParams.has('room');
    const mast=room?'<header class="mast" style="display:block;height:101px;box-sizing:border-box;position:sticky;top:0;z-index:40;background:#111">墨池</header>':'';
    const dock=room?'<div class="go-float" id="go-float" data-show="true"><button class="btn btn-small">只抽牌</button><button class="btn btn-small btn-primary">抽並生圖</button></div><button class="trash" id="trash" type="button">廢字簍</button>':'';
    res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/${front}/tokens.css"><link rel="stylesheet" href="/${front}/card.css"><link rel="stylesheet" href="/${front}/styles.css">${mast}<main style="height:1200px">字盒</main>${dock}`);
    return;
  }
  let file=resolve(root,'.'+decodeURIComponent(u.pathname));
  if(!existsSync(file)&&u.pathname.startsWith('/web6/'))file=resolve(root,'web',u.pathname.slice(6));
  if(!file.startsWith(root)){res.writeHead(403).end();return;}
  try{res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.json':'application/json','.woff2':'font/woff2'})[extname(file)]||'application/octet-stream');res.end(await readFile(file));}catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true});
let failed=0;
async function check(name,fn){
  try{await fn();console.log('ok',name);}catch(e){failed++;console.log('FAIL',name);console.log(e?.stack||e);}
}

// Windows 的 WinNAT 偶爾一陣一陣擋本機連線（ERR_NETWORK_ACCESS_DENIED、載不到模組）：不是測試壞，開頁重試幾次。
async function open(opts={}){
  for(let i=0;;i++){
    try{return await openOnce(opts);}
    catch(e){if(i>=8||!/ERR_NETWORK_ACCESS_DENIED|Failed to fetch dynamically imported module/.test(String(e)))throw e;await new Promise((r)=>setTimeout(r,2500));}
  }
}
async function openOnce(opts){
  const page=await browser.newPage({ colorScheme: "dark", viewport:{width:opts.width||1280,height:opts.height||860},isMobile:!!opts.isMobile,hasTouch:!!opts.isMobile,reducedMotion:opts.reduced?'reduce':'no-preference'});
  try{return await load(page,opts);}catch(e){await page.close();throw e;}
}
async function load(page,{cards=26,room=false}={}){
  await page.route('https://**/*',r=>r.abort());
  await page.goto(origin+'/fixture'+(room?'?room':''));
  await page.evaluate(async({front,cards,room})=>{
    if(room)localStorage.setItem('reflow.hand.open','true');
    const T=Array.from({length:cards},(_,i)=>'t'+i);
    window.T=T;window.pooled=new Set();
    let list=[...T];
    const store={list:()=>[...list],set(v){list=[...v];},onChange(){},has:(t)=>list.includes(t)};
    const {createHand}=await import(`/${front}/hand.js`);
    window.hand=createHand({key:'reflow.hand',store,startOpen:true,makeNode:(t)=>{const n=document.createElement('div');n.className='card';n.dataset.tag=t;n.textContent=t;n.style.height='120px';return n;},inPool:(t)=>pooled.has(t),onPlay(){}});
    if(!room)window.hand.setOpen(true);
    const body=document.querySelector('.fav-body');
    // 量：每張牌在畫面上的中心 x（跟捲動、動畫都算進去）。
    window.rects=()=>Object.fromEntries([...document.querySelectorAll('.fav-slot')].map((s)=>{const r=s.querySelector('.fav-card').getBoundingClientRect();return[s.dataset.tag,r.left+r.width/2];}));
    window.slotAnims=()=>document.getAnimations().filter((a)=>a.effect?.target?.classList?.contains('fav-slot'));
    window.frame=()=>new Promise((r)=>requestAnimationFrame(()=>r()));
    window.settle=async()=>{for(let i=0;i<40&&slotAnims().some((a)=>a.playState==='running');i++)await frame();for(const a of slotAnims())a.finish();await frame();};
    // 出牌（或回來）：跟房間一樣改卡池、叫 update；點下去那個 task 之後先跑一格 requestAnimationFrame 才畫。
    window.act=async(fn)=>{fn();hand.update();await frame();const an=slotAnims();for(const a of an)a.pause();return an;};
    window.at=(an,t)=>{for(const a of an)a.currentTime=t;return rects();};
    window.scrollEnd=async()=>{body.scrollLeft=body.scrollWidth;await frame();await frame();};
    window.visible=()=>{const br=body.getBoundingClientRect();return[...document.querySelectorAll('.fav-slot')].filter((s)=>{const r=s.querySelector('.fav-card').getBoundingClientRect();return r.left>=br.left&&r.right<=br.right;}).map((s)=>s.dataset.tag);};
    window.step=()=>{const c=[...document.querySelectorAll('.fav-slot')].slice(0,2).map((s)=>s.querySelector('.fav-card').getBoundingClientRect().left);return c[1]-c[0];};
  },{front,cards,room});
  await page.waitForTimeout(400);
  await page.evaluate(()=>settle());
  return page;
}

const near=(a,b,tol=1)=>Math.abs(a-b)<=tol;
function sameAll(before,after,skip=[]){
  for(const [t,x] of Object.entries(before)){if(skip.includes(t)||after[t]==null)continue;assert.ok(near(x,after[t]),`${t} jumped ${(after[t]-x).toFixed(1)}px at the first frame`);}
}

try{
  await check('playing a card from a scrolling tray: nobody jumps, left side stays, right side closes one step',async()=>{
    const page=await open();
    const r=await page.evaluate(async()=>{
      const vis=visible();const tag=vis[3];const step0=step();
      const before=rects();const an=await act(()=>pooled.add(tag));
      const f0=at(an,0);for(const a of an)a.finish();await frame();
      return{tag,vis,before,f0,end:rects(),step:step0,scroll:document.querySelector('.fav-hand').dataset.scroll,animated:an.length};
    });
    assert.equal(r.scroll,'true','fixture must be the scrolling tray');
    assert.ok(r.animated>0,'right side must slide in');
    sameAll(r.before,r.f0,[r.tag]);
    const i=r.vis.indexOf(r.tag);
    for(const t of r.vis.slice(0,i))assert.ok(near(r.before[t],r.end[t]),`${t} on the left must not move`);
    for(const t of r.vis.slice(i+1))assert.ok(near(r.end[t],r.before[t]-r.step,1.5),`${t} on the right must close one step`);
    await page.close();
  });

  await check('closing the gap: the nearest card moves first, farther ones a little later',async()=>{
    const page=await open();
    const r=await page.evaluate(async()=>{
      const vis=visible();const tag=vis[2];const before=rects();const an=await act(()=>pooled.add(tag));
      const mid=at(an,110);return{vis,tag,before,mid};
    });
    const i=r.vis.indexOf(r.tag);
    const moved=(t)=>Math.abs(r.mid[t]-r.before[t]);
    assert.ok(moved(r.vis[i+1])>moved(r.vis[i+2])+1,`nearest ${moved(r.vis[i+1]).toFixed(1)} must lead next ${moved(r.vis[i+2]).toFixed(1)}`);
    assert.ok(moved(r.vis[i+2])>moved(r.vis[i+4])+1,'and the next one leads the farther ones');
    await page.close();
  });

  await check('scrolled to the end: the scroll clamps without a jump; right side stays, left side moves in',async()=>{
    const page=await open();
    const r=await page.evaluate(async()=>{
      await scrollEnd();const vis=visible();const tag=vis[vis.length-3];const step0=step();
      const s0=document.querySelector('.fav-body').scrollLeft;
      const before=rects();const an=await act(()=>pooled.add(tag));
      const f0=at(an,0);const s1=document.querySelector('.fav-body').scrollLeft;
      for(const a of an)a.finish();await frame();
      return{vis,tag,before,f0,end:rects(),step:step0,s0,s1};
    });
    assert.ok(r.s1<r.s0-10,'fixture must actually clamp the scroll');
    sameAll(r.before,r.f0,[r.tag]);
    const i=r.vis.indexOf(r.tag);
    for(const t of r.vis.slice(i+1))assert.ok(near(r.before[t],r.end[t]),`${t} on the right must not move`);
    for(const t of r.vis.slice(0,i))assert.ok(near(r.end[t],r.before[t]+r.step,1.5),`${t} on the left must move in one step`);
    await page.close();
  });

  await check('a card coming back opens its slot without a jump; left side stays',async()=>{
    const page=await open();
    const r=await page.evaluate(async()=>{
      const vis=visible();const tag=vis[3];pooled.add(tag);hand.update();await settle();
      const before=rects();const an=await act(()=>pooled.delete(tag));
      const f0=at(an,0);for(const a of an)a.finish();await frame();
      return{vis,tag,before,f0,end:rects()};
    });
    sameAll(r.before,r.f0,[r.tag]);
    const i=r.vis.indexOf(r.tag);
    for(const t of r.vis.slice(0,i))assert.ok(near(r.before[t],r.end[t]),`${t} on the left must not move`);
    await page.close();
  });

  await check('phone: same, no half-card jump',async()=>{
    const page=await open({width:390,height:844,isMobile:true});
    const r=await page.evaluate(async()=>{
      const vis=visible();const tag=vis[1];const before=rects();const an=await act(()=>pooled.add(tag));
      return{tag,before,f0:at(an,0),scroll:document.querySelector('.fav-hand').dataset.scroll};
    });
    assert.equal(r.scroll,'true');
    sameAll(r.before,r.f0,[r.tag]);
    await page.close();
  });

  await check('reduced motion: no sliding animations',async()=>{
    const page=await open({reduced:true});
    const n=await page.evaluate(async()=>{const tag=visible()[3];const an=await act(()=>pooled.add(tag));return an.length;});
    assert.equal(n,0);
    await page.close();
  });

  // 牌從底下浮上來：記下每張的延遲（只記 .fav-card 上 fill: backwards 的那一種）。
  const spyRise=(page)=>page.evaluate(()=>{
    window.rises=[];const animate=Element.prototype.animate;
    Element.prototype.animate=function(k,o){if(this.classList?.contains('fav-card')&&o?.fill==='backwards')rises.push({tag:this.dataset.tag,delay:o.delay});return animate.call(this,k,o);};
  });
  await check('opening a tray with 80 cards only plays the cards you can see, from their own middle, within 300ms',async()=>{
    for(const at of ['start','middle']){
      const page=await open({width:390,height:844,isMobile:true,cards:80});await spyRise(page);
      const r=await page.evaluate(async(at)=>{
        hand.setOpen(false);await new Promise(r=>setTimeout(r,450));rises.length=0;
        if(at==='start')hand.setOpen(true);
        else{hand.setOpen(true);const b=document.querySelector('.fav-body');b.scrollLeft=2000;await frame();rises.length=0;hand.replace(T);}
        const br=document.querySelector('.fav-body').getBoundingClientRect();
        const seen=[...document.querySelectorAll('.fav-slot')].filter((s)=>{const c=s.getBoundingClientRect();return c.right>br.left+2&&c.left<br.right-2;}).map((s)=>s.dataset.tag);
        return{seen,rises};
      },at);
      const by=new Map(r.rises.map((x)=>[x.tag,x.delay]));
      assert.ok(r.seen.length>=3,'fixture shows a few cards');
      for(const t of r.seen)assert.ok(by.has(t),`${at}: ${t} is on screen and must rise`);
      assert.ok(r.rises.length<=r.seen.length+2,`${at}: ${r.rises.length} animations for ${r.seen.length} visible cards`);
      assert.ok(Math.max(...by.values())<=300,`${at}: last visible card starts at ${Math.max(...by.values())}ms`);
      const mid=by.get(r.seen[Math.floor(r.seen.length/2)]);
      assert.ok(mid<=by.get(r.seen[0])&&mid<=by.get(r.seen.at(-1)),`${at}: starts from the middle of what you see`);
      await page.close();
    }
  });
  await check('8 cards or fewer keep the original choreography (26ms per step from the middle, all of them)',async()=>{
    const page=await open({width:390,height:844,isMobile:true,cards:8});await spyRise(page);
    const r=await page.evaluate(async()=>{hand.setOpen(false);await new Promise(r=>setTimeout(r,450));rises.length=0;hand.setOpen(true);return rises.map((x)=>x.delay);});
    assert.deepEqual(r,[181,155,129,103,103,129,155,181]);
    await page.close();
  });

  const roomRects=(page)=>page.evaluate(()=>{
    const hit=(s)=>{const e=document.querySelector(s),r=e.getBoundingClientRect(),x=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return!!x&&e.contains(x);};
    const h=document.querySelector('.fav-hand').getBoundingClientRect(),b=document.querySelector('.fav-body');
    const c=document.querySelector('.fav-card');b.scrollTop=9999;const last=c.getBoundingClientRect().bottom;b.scrollTop=0;
    return{open:document.body.dataset.favHandOpen,stored:localStorage.getItem('reflow.hand.open'),top:h.top,bottom:h.bottom,mast:document.querySelector('.mast').getBoundingClientRect().bottom,tab:hit('.fav-tab'),trash:hit('.trash'),draw:hit('.go-float .btn-primary'),reach:last<=h.bottom+1,sideways:b.scrollWidth>b.clientWidth};
  });
  for(const [w,h] of [[844,390],[667,375],[932,430]])await check(`short screen ${w}x${h}: starts closed, opens below the masthead, nothing gets covered or pushed out`,async()=>{
    const page=await open({width:w,height:h,isMobile:true,room:true});
    const a=await roomRects(page);
    assert.equal(a.open,'false','starts closed');assert.equal(a.stored,'true','the saved switch is untouched');
    assert.ok(a.tab&&a.trash,'label and trash can be tapped');
    await page.locator('.fav-tab').tap();await page.waitForTimeout(600);
    const b=await roomRects(page);
    assert.equal(b.open,'true');
    assert.ok(b.top>=b.mast,`tray top ${b.top} must stay below the masthead ${b.mast}`);
    assert.ok(b.tab,'collapse button can be tapped');assert.ok(b.trash,'trash can be tapped');assert.ok(b.draw,'draw button can be tapped');
    assert.ok(b.reach&&b.sideways,'every card can be scrolled into view');
    await page.locator('.fav-tab').tap();await page.waitForTimeout(500);
    const c=await roomRects(page);
    assert.equal(c.open,'false');assert.equal(c.stored,'true','opening and closing here is not saved');
    await page.setViewportSize({width:h,height:w});await page.waitForTimeout(400);
    assert.equal((await roomRects(page)).open,'true','upright again: back to the saved state');
    await page.close();
  });
}finally{
  await browser.close();
  server.close();
}
if(failed){console.log(`${failed} failed`);process.exit(1);}
console.log('all ok');
