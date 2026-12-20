'use strict';
const $=id=>document.getElementById(id);
const STY={scalp:{h:'1h',e:'5m',n:'Scalping'},day:{h:'4h',e:'15m',n:'Günlük'},swing:{h:'1d',e:'4h',n:'Swing'}};
const HOSTS=['https://data-api.binance.vision','https://api.binance.com'];
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

async function klines(sym,tf){
  for(const h of HOSTS){
    try{const r=await fetch(`${h}/api/v3/klines?symbol=${sym}&interval=${tf}&limit=300`);
      if(!r.ok)continue;const j=await r.json();
      return j.map(k=>({o:+k[1],h:+k[2],l:+k[3],c:+k[4],v:+k[5]}));}catch(e){}
  }
  throw new Error('Binance datasına qoşulmaq olmadı. Simvolu (məs. BTCUSDT) və şəbəkəni yoxla.');
}
function parseCsv(t){
  return t.trim().split(/\n/).map(s=>s.trim().split(/[,;\t ]+/).map(Number))
    .filter(a=>a.length>=4&&a.slice(0,4).every(isFinite))
    .map(a=>({o:a[0],h:a[1],l:a[2],c:a[3],v:a[4]||0}));
}

/* ---- indikatorlar ---- */
const ema=(a,p)=>{const k=2/(p+1),r=[];a.forEach((x,i)=>r.push(i?x*k+r[i-1]*(1-k):x));return r;};
function rsi(c,p=14){
  const r=Array(c.length).fill(50);let g=0,l=0;
  for(let i=1;i<c.length;i++){
    const d=c[i]-c[i-1],u=Math.max(d,0),w=Math.max(-d,0);
    if(i<=p){g+=u/p;l+=w/p;}else{g=(g*(p-1)+u)/p;l=(l*(p-1)+w)/p;}
    if(i>=p)r[i]=l===0?100:100-100/(1+g/l);
  }
  return r;
}
function atr(b,p=14){
  let a=0;const r=[];
  b.forEach((x,i)=>{
    const tr=i?Math.max(x.h-x.l,Math.abs(x.h-b[i-1].c),Math.abs(x.l-b[i-1].c)):x.h-x.l;
    a=i<p?(a*i+tr)/(i+1):(a*(p-1)+tr)/p;r.push(a);
  });
  return r;
}
function macdHist(c){
  const e12=ema(c,12),e26=ema(c,26),m=e12.map((x,i)=>x-e26[i]),s=ema(m,9);
  return m.map((x,i)=>x-s[i]);
}
function pivots(b){
  const hi=[],lo=[],s=Math.max(3,b.length-150);
  for(let i=s;i<b.length-3;i++){
    let H=true,L=true;
    for(let j=1;j<=3;j++){
      if(b[i].h<=b[i-j].h||b[i].h<=b[i+j].h)H=false;
      if(b[i].l>=b[i-j].l||b[i].l>=b[i+j].l)L=false;
    }
    if(H)hi.push(b[i].h);if(L)lo.push(b[i].l);
  }
  return{hi,lo};
}
function trend(b){
  const c=b.map(x=>x.c),e20=ema(c,20),e50=ema(c,50),e200=ema(c,200),i=c.length-1;
  if(e20[i]>e50[i]&&e50[i]>e200[i]&&c[i]>e50[i])return 1;
  if(e20[i]<e50[i]&&e50[i]<e200[i]&&c[i]<e50[i])return -1;
  return 0;
}

/* ---- bir istiqamət üzrə 7 şərt ---- */
function evalSide(side,E,T,o){
  const c=E.map(x=>x.c),n=c.length-1,A=atr(E)[n],px=c[n],R=rsi(c),H=macdHist(c),pv=pivots(E);
  const k=E[n],p=E[n-1],e50=ema(c,50)[n],body=Math.abs(k.c-k.o),rng=(k.h-k.l)||1e-9;
  const near=(side===1?pv.lo:pv.hi).filter(x=>Math.abs(x-px)<=A*1.2);
  const zone=near.length>0||Math.abs(px-e50)<=A*.8;
  const eng=side===1?(k.c>k.o&&p.c<p.o&&k.c>=p.o&&k.o<=p.c):(k.c<k.o&&p.c>p.o&&k.c<=p.o&&k.o>=p.c);
  const wick=side===1?Math.min(k.o,k.c)-k.l:k.h-Math.max(k.o,k.c);
  const pin=wick>=2*body&&wick>rng*.5;
  const ind=side===1?(R[n]<68&&R[n]>R[n-1]&&H[n]>H[n-1]):(R[n]>32&&R[n]<R[n-1]&&H[n]<H[n-1]);
  const avgV=E.slice(-21,-1).reduce((s,x)=>s+x.v,0)/20;
  const risk=1.5*A,opp=side===1?pv.hi.filter(x=>x>px):pv.lo.filter(x=>x<px);
  const nearest=opp.length?(side===1?Math.min(...opp):Math.max(...opp)):null;
  const room=nearest===null||Math.abs(nearest-px)>=2*risk;
  const tp1=px+side*2*risk;
  const tp2=nearest!==null&&Math.abs(nearest-px)>=3*risk?nearest:px+side*3*risk;
  const checks=[
    [T===side,'Böyük çərçivə trendi istiqamətlə uyğundur'],
    [zone,'Qiymət dəstək/müqavimət və ya EMA50 zonasındadır'],
    [eng||pin,'Şam təsdiqi var (engulfing və ya pin bar)'],
    [ind,'RSI və MACD təsdiqi var'],
    [k.v>=avgV,'Həcm ortalamadan aşağı deyil'],
    [o.news,'Yaxın xəbər riski yoxdur'],
    [room,'Hədəfə qədər kifayət qədər yer var (R/G ≥ 1:2)']
  ];
  return{side,score:checks.filter(x=>x[0]).length,checks,px,sl:px-side*risk,tp1,tp2,risk,rsi:R[n]};
}
function analyze(H,E,o){
  const T=trend(H),L=evalSide(1,E,T,o),S=evalSide(-1,E,T,o),b=L.score>=S.score?L:S;
  let dec='GÖZLƏ',mult=0;
  if(b.checks[0][0]&&b.score>=6){dec=b.side===1?'AL':'SAT';mult=1;}
  else if(b.checks[0][0]&&b.score===5){dec=b.side===1?'AL':'SAT';mult=.5;}
  const riskAmt=o.cap*(o.risk/100)*mult,qty=mult?riskAmt/b.risk:0;
  return{...b,dec,mult,T,riskAmt,qty,notional:qty*b.px,margin:qty*b.px/o.lev};
}

/* ---- UI ---- */
const fx=v=>v>=100?v.toFixed(2):v>=1?v.toFixed(4):v.toFixed(6);
const nf=v=>v.toLocaleString('en-US',{maximumFractionDigits:v>=100?2:6});
function render(r,meta){
  const cls=r.dec==='AL'?'long':r.dec==='SAT'?'short':'wait';
  let h=`<p class="dec ${cls}">${r.dec}</p><p class="sub">${esc(meta)} | siqnal balı ${r.score}/7${r.mult===.5?' | yarım risk':''}</p>`;
  if(r.mult){
    h+=`<table>
    <tr><td>Giriş</td><td>${fx(r.px)}</td></tr>
    <tr><td>Stop-loss</td><td>${fx(r.sl)}</td></tr>
    <tr><td>Take-profit 1 (50% bağla)</td><td>${fx(r.tp1)}</td></tr>
    <tr><td>Take-profit 2</td><td>${fx(r.tp2)}</td></tr>
    <tr><td>Risk məbləği</td><td>${nf(r.riskAmt)}</td></tr>
    <tr><td>Mövqe ölçüsü</td><td>${nf(r.qty)}</td></tr>
    <tr><td>Mövqe dəyəri</td><td>${nf(r.notional)}</td></tr>
    <tr><td>Lazım olan marja</td><td>${nf(r.margin)}</td></tr></table>`;
  }else h+='<p>Şərtlər kifayət qədər üst-üstə düşmür. Bu halda əməliyyat açmamaq da bir qərardır.</p>';
  h+='<ul>'+r.checks.map(c=>`<li class="${c[0]?'ok':'no'}">${c[1]}</li>`).join('')+'</ul>';
  if(r.mult)h+='<button id="sv" class="ghost">Jurnala yaz</button>';
  h+=`<p class="small">Siqnal şərtləri pozularsa (qiymət stop səviyyəsini keçərsə) ssenari etibarsızdır. TP1-də stop-u girişə çək. Nəticə zəmanət deyil.</p>`;
  const o=$('out');o.innerHTML=h;o.hidden=false;
  if($('sv'))$('sv').onclick=()=>{journalAdd({t:new Date().toLocaleString(),m:meta,d:r.dec,p:fx(r.px)});$('sv').disabled=true;};
}
function journal(){try{return JSON.parse(localStorage.getItem('jr')||'[]');}catch(e){return[];}}
function journalAdd(x){const j=journal();j.unshift(x);try{localStorage.setItem('jr',JSON.stringify(j.slice(0,100)));}catch(e){}drawJournal();}
function drawJournal(){const j=journal();$('jr').innerHTML=j.length?j.map(x=>`<div class="j"><span>${esc(x.t)}<br>${esc(x.m)}</span><span>${esc(x.d)} @ ${esc(x.p)}</span></div>`).join(''):'<p class="small">Hələ qeyd yoxdur.</p>';}

$('src').onchange=()=>{const c=$('src').value==='csv';$('csvW').hidden=!c;$('symW').hidden=c;};
$('clr').onclick=()=>{try{localStorage.removeItem('jr');}catch(e){}drawJournal();};
$('go').onclick=async()=>{
  const b=$('go');b.disabled=true;b.textContent='Yüklənir...';
  try{
    const st=STY[$('style').value],o={cap:+$('cap').value||0,risk:+$('risk').value||1,lev:Math.max(1,+$('lev').value||1),news:$('news').checked};
    let H,E,meta;
    if($('src').value==='csv'){
      E=H=parseCsv($('csv').value);
      if(E.length<60)throw new Error('CSV-də ən azı 60 düzgün sətir olmalıdır.');
      meta='CSV | '+st.n;
    }else{
      const sym=$('sym').value.toUpperCase().replace(/[^A-Z0-9]/g,'');
      if(!sym)throw new Error('Aktiv simvolunu yaz (məs. BTCUSDT).');
      [H,E]=await Promise.all([klines(sym,st.h),klines(sym,st.e)]);
      meta=`${sym} | ${st.n} (${st.h}/${st.e})`;
    }
    if(H.length<60||E.length<60)throw new Error('Kifayət qədər tarixi data yoxdur.');
    render(analyze(H,E,o),meta);
  }catch(e){const o=$('out');o.innerHTML=`<p class="err">${esc(e.message)}</p>`;o.hidden=false;}
  finally{b.disabled=false;b.textContent='Təhlil et';}
};
drawJournal();
if('serviceWorker' in navigator&&location.protocol.startsWith('http'))navigator.serviceWorker.register('sw.js').catch(()=>{});
