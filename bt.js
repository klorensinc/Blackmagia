'use strict';
/* Qrafik (giriş/SL/TP xətləri) və backtest */

function cssVar(n){return getComputedStyle(document.documentElement).getPropertyValue(n).trim()||'#888';}

function drawChart(cv,bars,lv){
  if(!cv||!bars||!bars.length)return;
  const dpr=window.devicePixelRatio||1,W=cv.clientWidth||340,Hh=cv.clientHeight||240;
  cv.width=Math.round(W*dpr);cv.height=Math.round(Hh*dpr);
  const g=cv.getContext('2d');g.scale(dpr,dpr);g.clearRect(0,0,W,Hh);
  const long=cssVar('--long'),short=cssVar('--short'),mut=cssVar('--mut'),line=cssVar('--line'),ink=cssVar('--ink'),wait=cssVar('--wait');
  const levels=lv?[['Giriş',lv.px,ink],['SL',lv.sl,short],['TP1',lv.tp1,long],['TP2',lv.tp2,long]]:[];
  let lo=Math.min(...bars.map(b=>b.l),...levels.map(x=>x[1])),hi=Math.max(...bars.map(b=>b.h),...levels.map(x=>x[1]));
  const pad=(hi-lo)*.06||1;lo-=pad;hi+=pad;
  const R=58,T=6,B=6,pw=W-R,ph=Hh-T-B,y=v=>T+(hi-v)/(hi-lo)*ph;
  g.font='11px system-ui,sans-serif';g.textBaseline='middle';
  // üfüqi şəbəkə
  g.strokeStyle=line;g.lineWidth=1;g.fillStyle=mut;
  for(let i=0;i<=4;i++){const v=lo+(hi-lo)*i/4,yy=y(v);g.beginPath();g.moveTo(0,yy);g.lineTo(pw,yy);g.stroke();g.fillText(fx(v),pw+4,yy);}
  // şamlar
  const n=bars.length,cw=pw/n;
  bars.forEach((b,i)=>{
    const x=i*cw+cw/2,up=b.c>=b.o;g.strokeStyle=g.fillStyle=up?long:short;
    g.beginPath();g.moveTo(x,y(b.h));g.lineTo(x,y(b.l));g.stroke();
    const top=y(Math.max(b.o,b.c)),bh=Math.max(1,Math.abs(y(b.o)-y(b.c)));
    g.fillRect(x-Math.max(1,cw*.3),top,Math.max(2,cw*.6),bh);
  });
  // səviyyələr
  levels.forEach(([name,v,col])=>{
    const yy=y(v);g.strokeStyle=col;g.fillStyle=col;g.setLineDash([5,4]);g.lineWidth=1.2;
    g.beginPath();g.moveTo(0,yy);g.lineTo(pw,yy);g.stroke();g.setLineDash([]);
    const tag=name+' '+fx(v),w=g.measureText(tag).width+8;
    g.fillRect(pw+1,yy-8,Math.min(w,R-1),16);g.fillStyle=cssVar('--bg');g.fillText(name,pw+4,yy);
  });
  if(lv){ // risk/mükafat zonaları
    const a=y(lv.px),s=y(lv.sl),t=y(lv.tp2);
    g.globalAlpha=.08;g.fillStyle=short;g.fillRect(0,Math.min(a,s),pw,Math.abs(s-a));
    g.fillStyle=long;g.fillRect(0,Math.min(a,t),pw,Math.abs(t-a));g.globalAlpha=1;
  }
  cv.setAttribute('aria-label',lv?`Qrafik: giriş ${fx(lv.px)}, stop ${fx(lv.sl)}, hədəf ${fx(lv.tp2)}`:'Qrafik');
}

function drawEquity(cv,pts){
  if(!cv||pts.length<2)return;
  const dpr=window.devicePixelRatio||1,W=cv.clientWidth||340,Hh=cv.clientHeight||180;
  cv.width=Math.round(W*dpr);cv.height=Math.round(Hh*dpr);
  const g=cv.getContext('2d');g.scale(dpr,dpr);
  const long=cssVar('--long'),short=cssVar('--short'),mut=cssVar('--mut'),line=cssVar('--line');
  const lo=Math.min(0,...pts),hi=Math.max(0,...pts),R=44,pw=W-R,y=v=>8+(hi-v)/((hi-lo)||1)*(Hh-16),x=i=>i/(pts.length-1)*pw;
  g.font='11px system-ui,sans-serif';g.textBaseline='middle';g.fillStyle=mut;
  g.strokeStyle=line;g.beginPath();g.moveTo(0,y(0));g.lineTo(pw,y(0));g.stroke();g.fillText('0R',pw+4,y(0));
  g.fillText((hi>0?'+':'')+hi.toFixed(1)+'R',pw+4,y(hi));if(lo<0)g.fillText(lo.toFixed(1)+'R',pw+4,y(lo));
  g.strokeStyle=pts[pts.length-1]>=0?long:short;g.lineWidth=2;g.beginPath();
  pts.forEach((v,i)=>i?g.lineTo(x(i),y(v)):g.moveTo(x(i),y(v)));g.stroke();
}

/* ---- Backtest ---- */
function btStats(T){
  const n=T.length,rs=T.map(t=>t.r),tot=rs.reduce((a,b)=>a+b,0);
  const pos=rs.filter(r=>r>0).reduce((a,b)=>a+b,0),neg=-rs.filter(r=>r<0).reduce((a,b)=>a+b,0);
  let cum=0,peak=0,dd=0,streak=0,worst=0;const eq=[0];
  rs.forEach(r=>{cum+=r;eq.push(cum);peak=Math.max(peak,cum);dd=Math.max(dd,peak-cum);streak=r<0?streak+1:0;worst=Math.max(worst,streak);});
  return{n,wins:rs.filter(r=>r>0).length,tot,avg:n?tot/n:0,pf:neg?pos/neg:(pos?Infinity:0),dd,worst,eq};
}

async function runBacktest(){
  const msg=$('btMsg'),out=$('btOut'),btn=$('btGo');
  btn.disabled=true;out.hidden=true;msg.className='small';msg.textContent='Data yüklənir...';
  try{
    const src=$('src').value,st=STY[$('style').value],N=+$('btN').value||2500;
    let sym='',H,E;
    if(src==='csv'){
      E=H=parseCsv($('csv').value);if(E.length<300)throw new Error('Backtest üçün CSV-də ən azı 300 şam olmalıdır.');
    }else{
      sym=$('sym').value.toUpperCase().trim().replace(src==='binance'?/[^A-Z0-9]/g:/[^A-Z0-9/.]/g,'');
      if(!sym)throw new Error('Aktiv simvolunu yaz.');
      E=await loadSeries(src,sym,st.e,N);
      const hNeed=Math.min(5000,260+Math.ceil(E.length*TFMS[st.e]/TFMS[st.h]));
      H=await loadSeries(src,sym,st.h,hNeed);
    }
    if(E.length<200||H.length<60)throw new Error('Backtest üçün kifayət qədər data yoxdur.');
    const o={cap:1000,risk:1,lev:1,news:true},T=[];
    let hp=0,next=0;
    const hasCt=!!(E[0].ct&&H[0].ct),t0=Date.now();
    for(let i=60;i<E.length-1;i++){
      if(i%120===0){msg.textContent=`Hesablanır: ${Math.round(i/E.length*100)}% (${T.length} əməliyyat)`;await new Promise(r=>setTimeout(r,0));}
      if(i<next)continue;
      let Hw,Ew=E.slice(Math.max(0,i-299),i+1);
      if(hasCt){
        while(hp<H.length&&H[hp].ct<=E[i].ct)hp++;
        if(hp<210)continue;
        Hw=H.slice(Math.max(0,hp-300),hp);
      }else Hw=Ew;
      const r=analyze(Hw,Ew,o,sym);
      if(!r.mult)continue;
      const p=SIM.start(r);let j=i+1;
      for(;j<E.length&&j<i+201&&!p.done;j++)SIM.step(p,E[j]);
      if(!p.done){
        if(j>=E.length)break; // data bitdi, əməliyyat tamamlanmayıb
        SIM.close(p,E[j-1].c,'timeout');
      }
      T.push({t:E[i].ct||0,side:r.side,r:p.r*r.mult,res:p.res,bars:j-i-1,px:r.px});
      next=j;
    }
    const S=btStats(T);
    const first=E[0].ct?new Date(E[0].ct).toLocaleDateString():'',last=E[E.length-1].ct?new Date(E[E.length-1].ct).toLocaleDateString():'';
    let h=`<h2>Backtest nəticəsi</h2><p class="sub">${esc(sym||'CSV')} | ${esc(st.n)} (${st.h}/${st.e}) | ${E.length} şam${first?' ('+esc(first)+' – '+esc(last)+')':''}</p>`;
    if(S.n<30)h+=`<p class="warn">Yalnız ${S.n} əməliyyat var. Bu say statistik nəticə üçün azdır (ən azı 30–100 lazımdır), rəqəmlərə etibar etmə.</p>`;
    if(!S.n)h+='<p>Bu dövrdə heç bir siqnal çıxmadı.</p>';
    else{
      h+=`<div class="rk-grid">
      <div><small>Əməliyyat sayı</small><b>${S.n}</b></div>
      <div><small>Qazanma faizi</small><b>${(S.wins/S.n*100).toFixed(0)}%</b></div>
      <div><small>Cəmi nəticə</small><b class="${S.tot>=0?'long':'short'}">${S.tot>0?'+':''}${S.tot.toFixed(1)}R</b></div>
      <div><small>Orta əməliyyat</small><b>${S.avg>0?'+':''}${S.avg.toFixed(2)}R</b></div>
      <div><small>Profit faktoru</small><b>${isFinite(S.pf)?S.pf.toFixed(2):'∞'}</b></div>
      <div><small>Maks. geriləmə</small><b>${S.dd.toFixed(1)}R</b></div>
      <div><small>Ən uzun uduzma seriyası</small><b>${S.worst}</b></div>
      <div><small>Kapitala təsir (1% risk)</small><b>${(S.tot*1).toFixed(1)}%</b></div></div>
      <canvas id="eq" class="chart eq" aria-label="Kapital əyrisi (R)"></canvas>
      <h3>Son əməliyyatlar</h3>`;
      h+=T.slice(-12).reverse().map(t=>`<div class="j"><span>${t.t?esc(new Date(t.t).toLocaleString()):''}<br>${t.side===1?'AL':'SAT'} @ ${esc(fx(t.px))}</span><span>${esc(RES_LABEL[t.res]||t.res)}<br><em class="${t.r>=0?'long':'short'}">${t.r>0?'+':''}${t.r.toFixed(2)}R</em></span></div>`).join('');
    }
    h+=`<p class="small">Qaydalar: eyni siqnal mühərriki, TP1-də 50% bağlanır, stop girişə çəkilir, qalan TP2-yə. Eyni şamda stop və hədəf toxunarsa stop sayılır. Komissiya, spred və sürüşmə (slippage) hesaba qatılmayıb, real nəticə bundan pis ola bilər. Xəbər şərti hər zaman "xəbər yoxdur" kimi qəbul olunub. Keçmiş nəticə gələcəyə zəmanət deyil.</p>`;
    out.innerHTML=h;out.hidden=false;
    if(S.n)drawEquity($('eq'),S.eq);
    msg.textContent=`Hazırdır (${((Date.now()-t0)/1000).toFixed(1)} san).`;
  }catch(e){msg.textContent=e.message;msg.className='small err';}
  finally{btn.disabled=false;}
}
$('btGo').onclick=runBacktest;
