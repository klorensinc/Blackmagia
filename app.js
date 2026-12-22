'use strict';
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const LS={
  get(k,d){try{const v=localStorage.getItem(k);return v===null?d:v;}catch(e){return d;}},
  set(k,v){try{localStorage.setItem(k,v);}catch(e){}},
  del(k){try{localStorage.removeItem(k);}catch(e){}}
};

/* ================= Tənzimləmələr ================= */
const VERSION='3.0.0';
const STY={scalp:{h:'1h',e:'5m',n:'Scalping',tv:'5'},day:{h:'4h',e:'15m',n:'Günlük',tv:'15'},swing:{h:'1d',e:'4h',n:'Swing',tv:'240'}};
const HOSTS=['https://data-api.binance.vision','https://api.binance.com'];
const TD_URL='https://api.twelvedata.com/time_series';
const TDI={'5m':'5min','15m':'15min','1h':'1h','4h':'4h','1d':'1day'};
const TFMS={'5m':3e5,'15m':9e5,'1h':36e5,'4h':144e5,'1d':864e5};
const SYMS={
  binance:['BTCUSDT','ETHUSDT','SOLUSDT','PAXGUSDT'],
  twelve:['XAU/USD','XAG/USD','EUR/USD','GBP/USD','USD/JPY','AAPL','SPY']
};
const DEF_SYM={binance:'BTCUSDT',twelve:'XAU/USD'};

/* ================= Data provayderləri ================= */
function fetchJson(url,ms=12000){
  const c=new AbortController(),t=setTimeout(()=>c.abort(),ms);
  return fetch(url,{signal:c.signal}).finally(()=>clearTimeout(t));
}
async function binanceKlines(sym,tf,limit=300,endTime){
  let invalid=false,blocked=false;
  for(const h of HOSTS){
    try{
      const r=await fetchJson(`${h}/api/v3/klines?symbol=${encodeURIComponent(sym)}&interval=${tf}&limit=${limit}${endTime?'&endTime='+endTime:''}`);
      if(r.status===400){invalid=true;break;}
      if(r.status===451||r.status===403){blocked=true;continue;}
      if(!r.ok)continue;
      const j=await r.json();
      return j.map(k=>({o:+k[1],h:+k[2],l:+k[3],c:+k[4],v:+k[5],t:+k[6],ct:+k[6]}));
    }catch(e){}
  }
  if(invalid)throw new Error(`Binance-də "${sym}" simvolu yoxdur. Qızıl və forex Binance-də yoxdur: mənbə kimi "Twelve Data" seç və XAU/USD yaz. Binance üçün nümunə: BTCUSDT, ETHUSDT, PAXGUSDT (qızıl token).`);
  if(blocked)throw new Error('Binance bu şəbəkədən/regiondan əlçatmazdır (giriş qadağan edilib). VPN olmadan başqa şəbəkə sına və ya Twelve Data istifadə et.');
  throw new Error('Binance datasına qoşulmaq olmadı. İnternet bağlantısını yoxla və bir az sonra yenidən sına.');
}
function parseTdTime(s){
  if(!s)return 0;
  const d=new Date(String(s).length<=10?s+'T00:00:00Z':String(s).replace(' ','T')+'Z');
  return isNaN(d)?0:d.getTime();
}
async function twelveSeries(sym,tf,key,size=300){
  const u=`${TD_URL}?symbol=${encodeURIComponent(sym)}&interval=${TDI[tf]}&outputsize=${size}&order=desc&apikey=${encodeURIComponent(key)}`;
  let j;
  try{const r=await fetchJson(u);j=await r.json();}
  catch(e){throw new Error('Twelve Data-ya qoşulmaq olmadı. Şəbəkəni yoxla.');}
  if(!j||j.status==='error'||!Array.isArray(j.values))throw new Error('Twelve Data: '+((j&&j.message)||'cavab alınmadı'));
  return j.values.slice().reverse().map(x=>{const t=parseTdTime(x.datetime);return{o:+x.open,h:+x.high,l:+x.low,c:+x.close,v:+(x.volume||0),t,ct:t+(TFMS[tf]||0)};});
}
async function binancePaged(sym,tf,total){
  let out=[],end;
  while(out.length<total){
    const want=Math.min(1000,total-out.length);
    const part=await binanceKlines(sym,tf,want,end);
    if(!part.length)break;
    out=part.concat(out);
    end=part[0].ct-TFMS[tf]; // əvvəlki səhifənin ilk şamından bir az əvvəl (açılış vaxtından -1ms)
    if(part.length<want)break;
  }
  return out;
}
function needKey(){const k=tdKey();if(!k)throw new Error('Twelve Data açarı yoxdur. "API" bölməsinə keçib açarı əlavə et.');return k;}
async function loadSeries(src,sym,tf,n=300){
  if(src==='binance')return n>1000?binancePaged(sym,tf,n):binanceKlines(sym,tf,n);
  return twelveSeries(sym,tf,needKey(),Math.min(5000,n));
}
async function fetchPair(src,sym,st,n=300){
  return Promise.all([loadSeries(src,sym,st.h,n),loadSeries(src,sym,st.e,n)]);
}
function parseCsv(t){
  return t.trim().split(/\n/).map(s=>s.trim().split(/[,;\t ]+/).map(Number))
    .filter(a=>a.length>=4&&a.slice(0,4).every(isFinite))
    .map(a=>({o:a[0],h:a[1],l:a[2],c:a[3],v:a[4]||0}));
}

/* ================= İndikatorlar ================= */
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

/* ================= Siqnal mühərriki ================= */
function evalSide(side,E,T,o){
  const c=E.map(x=>x.c),n=c.length-1,A=atr(E)[n],px=c[n],R=rsi(c),H=macdHist(c),pv=pivots(E);
  const k=E[n],p=E[n-1],e50=ema(c,50)[n],body=Math.abs(k.c-k.o),rng=(k.h-k.l)||1e-9;
  const near=(side===1?pv.lo:pv.hi).filter(x=>Math.abs(x-px)<=A*1.2);
  const zone=near.length>0||Math.abs(px-e50)<=A*.8;
  const eng=side===1?(k.c>k.o&&p.c<p.o&&k.c>=p.o&&k.o<=p.c):(k.c<k.o&&p.c>p.o&&k.c<=p.o&&k.o>=p.c);
  const wick=side===1?Math.min(k.o,k.c)-k.l:k.h-Math.max(k.o,k.c);
  const pin=wick>=2*body&&wick>rng*.5;
  const ind=side===1?(R[n]<68&&R[n]>R[n-1]&&H[n]>H[n-1]):(R[n]>32&&R[n]<R[n-1]&&H[n]<H[n-1]);
  const noVol=E.every(x=>!x.v);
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
    [ind,'RSI və MACD təsdiqi var']
  ];
  if(!noVol)checks.push([k.v>=avgV,'Həcm ortalamadan aşağı deyil']);
  checks.push([o.news,'Yaxın xəbər riski yoxdur'],[room,'Hədəfə qədər kifayət qədər yer var (R/G ≥ 1:2)']);
  return{side,score:checks.filter(x=>x[0]).length,max:checks.length,noVol,checks,px,sl:px-side*risk,tp1,tp2,risk,rsi:R[n]};
}

/* Alət növü: lot ölçüsü və valyuta təxmini üçün */
function instrument(sym){
  const s=String(sym||'').toUpperCase();
  if(/^XAU\/?USD$/.test(s))return{kind:'gold',contract:100,unit:'unce',base:'XAU',quote:'USD'};
  if(/^XAG\/?USD$/.test(s))return{kind:'silver',contract:5000,unit:'unce',base:'XAG',quote:'USD'};
  const m=s.match(/^([A-Z]{3})\/([A-Z]{3})$/);
  if(m)return{kind:'forex',contract:100000,unit:'vahid',base:m[1],quote:m[2]};
  return{kind:'other',contract:0,unit:'vahid',base:'',quote:''};
}

function analyze(H,E,o,sym){
  const T=trend(H),L=evalSide(1,E,T,o),S=evalSide(-1,E,T,o),b=L.score>=S.score?L:S;
  let dec='GÖZLƏ',mult=0;
  const full=b.max-1,half=b.max-2;
  if(b.checks[0][0]&&b.score>=full){dec=b.side===1?'AL':'SAT';mult=1;}
  else if(b.checks[0][0]&&b.score===half){dec=b.side===1?'AL':'SAT';mult=.5;}
  const ins=instrument(sym);
  const riskAmt=o.cap*(o.risk/100)*mult;
  // USD baza olan cütlərdə (USD/JPY) zərər kotirovka valyutasındadır
  const usdBase=ins.kind==='forex'&&ins.base==='USD'&&ins.quote!=='USD';
  const qty=mult?(usdBase?riskAmt*b.px/b.risk:riskAmt/b.risk):0;
  const notional=usdBase?qty:qty*b.px;
  const margin=notional/o.lev;
  const move1=Math.abs(b.tp1-b.px),move2=Math.abs(b.tp2-b.px);
  const toUsd=usdBase?(1/b.px):1;
  const gain1=qty*move1*toUsd,gain2=qty*move2*toUsd;
  const stopPct=b.risk/b.px*100;
  let pts=0;const why=[];
  if(o.risk>3){pts+=2;why.push('risk faizi 3%-dən yüksəkdir');}else if(o.risk>2){pts+=1;why.push('risk faizi 2%-dən yüksəkdir');}
  if(margin>o.cap){pts+=3;why.push('lazım olan marja kapitaldan çoxdur');}else if(margin>o.cap*.5){pts+=1;why.push('marja kapitalın yarısından çoxdur');}
  if(o.lev>10){pts+=1;why.push('leverage 10x-dən yüksəkdir');}
  if(mult===.5){pts+=1;why.push('siqnal balı yarım risk səviyyəsindədir');}
  if(stopPct>3){pts+=1;why.push('stop məsafəsi qiymətin 3%-dən çoxdur (yüksək volatillik)');}
  const level=!mult?null:pts>=3?'Yüksək':pts>=1?'Orta':'Aşağı';
  const missing=b.checks.filter(x=>!x[0]).map(x=>x[1]);
  return{...b,dec,mult,T,riskAmt,qty,notional,margin,gain1,gain2,stopPct,ins,usdBase,level,why,missing,
    lots:ins.contract&&mult?qty/ins.contract:0};
}

/* ================= Nəticə kartı ================= */
const fx=v=>v>=100?v.toFixed(2):v>=1?v.toFixed(4):v.toFixed(6);
const nf=v=>v.toLocaleString('en-US',{maximumFractionDigits:v>=100?2:6});
const money=v=>'$'+v.toLocaleString('en-US',{maximumFractionDigits:2});
let lastResult=null;
function render(r,meta,warn,sym){
  lastResult={r,meta,sym};
  const cls=r.dec==='AL'?'long':r.dec==='SAT'?'short':'wait';
  const dirTxt=r.dec==='AL'?'Qiymətin yuxarı getməsinə əsaslanan əməliyyat (Long)':r.dec==='SAT'?'Qiymətin aşağı düşməsinə əsaslanan əməliyyat (Short)':'Hazırda əməliyyat açmaq tövsiyə olunmur';
  let h=`<p class="dec ${cls}">${r.dec}</p><p class="sub">${esc(dirTxt)}</p><p class="sub">${esc(meta)} | siqnal balı ${r.score}/${r.max}${r.mult===.5?' | yarım risk':''}</p>`;
  if(r.bars)h+='<canvas id="ch" class="chart" aria-label="Qrafik"></canvas>';
  if(warn)h+=`<p class="warn">${esc(warn)}</p>`;
  if(r.noVol)h+='<p class="small">Bu data mənbəyində həcm yoxdur, ona görə həcm şərti hesaba qatılmadı (6 şərt üzrə qiymətləndirmə).</p>';
  if(r.mult){
    const lvlCls=r.level==='Aşağı'?'lv-low':r.level==='Orta'?'lv-mid':'lv-high';
    h+=`<div class="riskcard"><div class="rk-top"><b>Risk kartı</b><span class="badge ${lvlCls}">Risk səviyyəsi: ${esc(r.level)}</span></div>
    <div class="rk-grid">
      <div><small>Maksimum itki</small><b class="short">−${money(r.riskAmt)}</b></div>
      <div><small>TP1 qazancı (tam mövqe)</small><b class="long">+${money(r.gain1)}</b></div>
      <div><small>TP2 qazancı (tam mövqe)</small><b class="long">+${money(r.gain2)}</b></div>
      <div><small>Stop məsafəsi</small><b>${fx(r.risk)} (${r.stopPct.toFixed(2)}%)</b></div>
      <div><small>Risk/Gəlir</small><b>1 : 2 (TP1), 1 : ${(Math.abs(r.tp2-r.px)/r.risk).toFixed(1)} (TP2)</b></div>
      <div><small>Kapitalın riski</small><b>${(r.riskAmt/(+$('cap').value||1)*100).toFixed(2)}%</b></div>
    </div>`;
    if(r.why.length)h+=`<p class="small">Risk artıran amillər: ${esc(r.why.join('; '))}.</p>`;
    if(r.margin>(+$('cap').value||0))h+='<p class="warn">Lazım olan marja kapitaldan çoxdur. Leverage-i artırmaq əvəzinə risk faizini və ya mövqe ölçüsünü azalt.</p>';
    h+='</div>';
    h+=`<table>
    <tr><td>Giriş</td><td>${fx(r.px)}</td></tr>
    <tr><td>Stop-loss</td><td>${fx(r.sl)}</td></tr>
    <tr><td>Take-profit 1 (50% bağla)</td><td>${fx(r.tp1)}</td></tr>
    <tr><td>Take-profit 2</td><td>${fx(r.tp2)}</td></tr>
    <tr><td>Mövqe ölçüsü</td><td>${nf(r.qty)} ${esc(r.ins.unit)}</td></tr>`;
    if(r.lots)h+=`<tr><td>Təxmini lot (1 lot = ${nf(r.ins.contract)} ${esc(r.ins.unit)})</td><td>${r.lots.toFixed(3)}</td></tr>`;
    h+=`<tr><td>Mövqe dəyəri</td><td>${nf(r.notional)}</td></tr>
    <tr><td>Lazım olan marja</td><td>${nf(r.margin)}</td></tr></table>`;
    if(r.ins.kind==='forex'&&r.ins.quote!=='USD'&&!r.usdBase)h+='<p class="small">Bu cütdə mənfəət/zərər kotirovka valyutasındadır, lot hesabı təxminidir. Brokerin kalkulyatorunda yoxla.</p>';
    if(r.ins.contract)h+='<p class="small">Lot ölçüsü brokerdən asılı ola bilər. Əməliyyatdan əvvəl brokerin kontrakt ölçüsünü yoxla.</p>';
  }else{
    h+='<p>Şərtlər kifayət qədər üst-üstə düşmür. Bu halda əməliyyat açmamaq da bir qərardır.</p>';
    if(r.missing.length)h+=`<p class="small">Ödənməyən şərtlər: ${esc(r.missing.join('; '))}.</p>`;
  }
  h+='<h3>Niyə bu nəticə?</h3><ul>'+r.checks.map(c=>`<li class="${c[0]?'ok':'no'}">${esc(c[1])}</li>`).join('')+'</ul>';
  if(r.mult&&r.src)h+=`<button id="op" type="button">Əməliyyat aç (${esc(typeof modeLabel==='function'?modeLabel():'Kağız')})</button>`;
  if(r.mult)h+='<button id="sv" class="ghost">Jurnala yaz</button>';
  h+=`<p class="small">Qiymət stop səviyyəsini keçərsə ssenari etibarsızdır. TP1-də stop-u girişə çək. Nəticə zəmanət deyil, təhsil məqsədlidir.</p>`;
  const out=$('out');out.innerHTML=h;out.hidden=false;
  if($('ch')&&typeof drawChart==='function')drawChart($('ch'),r.bars,r.mult?r:null);
  if($('op')&&typeof openFromResult==='function')$('op').onclick=()=>openFromResult(r);
  if($('sv'))$('sv').onclick=()=>{
    journalAdd({id:Date.now(),t:new Date().toLocaleString(),m:meta,d:r.dec,side:r.side,e:r.px,sl:r.sl,tp1:r.tp1,tp2:r.tp2,amt:r.riskAmt,s:'open'});
    $('sv').disabled=true;$('sv').textContent='Jurnala yazıldı';
  };
}

/* ================= Jurnal ================= */
function journal(){try{return JSON.parse(LS.get('jr','[]'));}catch(e){return[];}}
function saveJournal(j){LS.set('jr',JSON.stringify(j.slice(0,100)));}
function journalAdd(x){const j=journal();j.unshift(x);saveJournal(j);drawJournal();}
const RES={tp1:2,tp2:3,sl:-1};
function journalSet(id,s){
  const j=journal();const x=j.find(y=>y.id===id);
  if(x){x.s=s;saveJournal(j);drawJournal();}
}
function drawJournal(){
  const j=journal();
  const closed=j.filter(x=>RES[x.s]!==undefined);
  const wins=closed.filter(x=>RES[x.s]>0).length;
  const totR=closed.reduce((s,x)=>s+RES[x.s],0);
  $('jstat').innerHTML=closed.length
    ?`<div class="rk-grid"><div><small>Bağlanmış</small><b>${closed.length}</b></div><div><small>Qazanma faizi</small><b>${(wins/closed.length*100).toFixed(0)}%</b></div><div><small>Cəmi (R)</small><b class="${totR>=0?'long':'short'}">${totR>0?'+':''}${totR}R</b></div></div><p class="small">TP1 = +2R, TP2 = +3R, SL = −1R sayılır. Nəticəni əməliyyat bitəndə özün qeyd et.</p>`
    :'<p class="small">Nəticə qeyd etdikcə burada qazanma faizi və R göstəriləcək. Real statistika üçün ən azı 30 əməliyyat lazımdır.</p>';
  $('jr').innerHTML=j.length?j.map(x=>{
    const open=x.s==='open';
    const lbl={tp1:'TP1 ✓',tp2:'TP2 ✓',sl:'SL ✗',x:'Ləğv'}[x.s]||'';
    const price=x.e!==undefined?fx(+x.e):x.p;
    let h=`<div class="j"><span>${esc(x.t)}<br>${esc(x.m)}</span><span>${esc(x.d)} @ ${esc(price)}${lbl?`<br><em>${esc(lbl)}</em>`:''}</span></div>`;
    if(open)h+=`<div class="jb" data-id="${x.id}"><button class="ghost sm" data-r="tp1">TP1</button><button class="ghost sm" data-r="tp2">TP2</button><button class="ghost sm" data-r="sl">SL</button><button class="ghost sm" data-r="x">Ləğv</button></div>`;
    return h;
  }).join(''):'<p class="small">Hələ qeyd yoxdur.</p>';
  $('jr').querySelectorAll('.jb').forEach(d=>d.querySelectorAll('button').forEach(b=>b.onclick=()=>journalSet(+d.dataset.id,b.dataset.r)));
}

/* ================= API menyusu ================= */
function tdKey(){return LS.get('key_twelve','');}
function drawApiStatus(){
  const k=tdKey();
  $('stTwelve').textContent=k?'Açar saxlanıb':'Açar lazımdır';
  $('stTwelve').className='chip '+(k?'ok':'warnc');
  $('keyTwelve').value='';
  $('keyTwelve').placeholder=k?('Saxlanıb: ••••'+k.slice(-4)):'Twelve Data API açarını yapışdır';
}
async function testBinance(){
  const o=$('tBinance');o.textContent='Yoxlanılır...';
  for(const h of HOSTS){
    try{const r=await fetchJson(h+'/api/v3/ping',8000);if(r.ok){o.textContent='Qoşulma uğurludur ✓';o.className='small okc';return;}}catch(e){}
  }
  o.textContent='Qoşulmaq olmadı. Şəbəkəni yoxla.';o.className='small err';
}
async function testTwelve(){
  const o=$('tTwelve'),k=tdKey();
  if(!k){o.textContent='Əvvəl açarı saxla.';o.className='small err';return;}
  o.textContent='Yoxlanılır...';o.className='small';
  try{const v=await twelveSeries('XAU/USD','1h',k,1);o.textContent=v.length?'Açar işləyir ✓ (XAU/USD cavab verdi)':'Cavab boşdur.';o.className='small '+(v.length?'okc':'err');}
  catch(e){o.textContent=e.message;o.className='small err';}
}
function tvSymbol(src,sym){
  const s=String(sym||'').toUpperCase();
  if(/^(XAU|XAG)\/?USD$/.test(s)||/^[A-Z]{3}\/[A-Z]{3}$/.test(s))return 'OANDA:'+s.replace('/','');
  if(src==='binance')return 'BINANCE:'+s;
  return s;
}
function showTV(){
  const src=$('src').value,sym=src==='csv'?'':$('sym').value;
  const box=$('tvBox');box.replaceChildren();
  if(!sym){box.textContent='TradingView qrafiki üçün Binance və ya Twelve Data seç və aktiv yaz.';return;}
  const dark=matchMedia('(prefers-color-scheme: dark)').matches;
  const st=STY[$('style').value];
  const add=(file,cfg,h)=>{
    const w=document.createElement('div');w.className='tradingview-widget-container';w.style.height=h+'px';
    const inner=document.createElement('div');inner.className='tradingview-widget-container__widget';inner.style.height='100%';
    const s=document.createElement('script');s.async=true;
    s.src='https://s3.tradingview.com/external-embedding/'+file;
    s.textContent=JSON.stringify(cfg);
    w.append(inner,s);box.append(w);
  };
  const base={symbol:tvSymbol(src,sym),width:'100%',locale:'en',colorTheme:dark?'dark':'light',isTransparent:true};
  add('embed-widget-advanced-chart.js',{...base,height:420,interval:st.tv,timezone:'Etc/UTC',style:'1',allow_symbol_change:false,hide_side_toolbar:true,save_image:false},420);
  const tvI={'5':'5m','15':'15m','240':'4h'}[st.tv]||'15m';
  add('embed-widget-technical-analysis.js',{...base,height:380,interval:tvI,showIntervalTabs:true},380);
}

/* ================= Naviqasiya və UI ================= */
function showTab(n){
  document.querySelectorAll('[data-tab]').forEach(s=>s.hidden=s.dataset.tab!==n);
  document.querySelectorAll('.tabs button').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.go===n)));
  LS.set('tab',n);
}
function applySource(){
  const src=$('src').value,csv=src==='csv';
  $('csvW').hidden=!csv;$('symW').hidden=csv;
  if(!csv){
    $('symList').innerHTML=SYMS[src].map(x=>`<option value="${esc(x)}">`).join('');
    $('sym').value=LS.get('sym_'+src,DEF_SYM[src]);
    $('symHint').textContent=src==='twelve'
      ?'Nümunə: XAU/USD (qızıl), EUR/USD, AAPL. Açar API bölməsindədir.'
      :'Kripto: BTCUSDT. Qızıl izləmək üçün PAXGUSDT (qızıl token) var, amma XAU/USD ilə eyni deyil.';
  }
}
function loadPrefs(){
  const src=LS.get('src','binance');$('src').value=['binance','twelve','csv'].includes(src)?src:'binance';
  for(const k of ['style','cap','risk','lev']){const v=LS.get('p_'+k,null);if(v!==null)$(k).value=v;}
  applySource();
}
function savePrefs(){
  LS.set('src',$('src').value);
  for(const k of ['style','cap','risk','lev'])LS.set('p_'+k,$(k).value);
  if($('src').value!=='csv')LS.set('sym_'+$('src').value,$('sym').value);
}

$('src').onchange=applySource;
$('clr').onclick=()=>{LS.del('jr');drawJournal();};
document.querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>showTab(b.dataset.go));
$('goApi').onclick=e=>{e.preventDefault();showTab('api');};
$('tBtnBinance').onclick=testBinance;
$('tBtnTwelve').onclick=testTwelve;
$('saveTwelve').onclick=()=>{
  const v=$('keyTwelve').value.trim();
  if(!v&&tdKey()){$('tTwelve').textContent='Açar artıq saxlanıb və işləyir. Dəyişmək istəsən, yeni açarı sahəyə yapışdırıb Saxla-ya bas.';$('tTwelve').className='small okc';return;}
  if(!v){$('tTwelve').textContent='Açarı sahəyə yapışdır, sonra Saxla-ya bas.';$('tTwelve').className='small err';return;}
  if(!/^[A-Za-z0-9_-]{8,}$/.test(v)){$('tTwelve').textContent='Açar düzgün görünmür. Yalnız hərf, rəqəm, - və _ ola bilər.';$('tTwelve').className='small err';return;}
  LS.set('key_twelve',v);drawApiStatus();$('tTwelve').textContent='Açar bu cihazda saxlandı.';$('tTwelve').className='small okc';
};
$('delTwelve').onclick=()=>{LS.del('key_twelve');drawApiStatus();$('tTwelve').textContent='Açar silindi.';$('tTwelve').className='small';};
$('tvBtn').onclick=showTV;

$('go').onclick=async()=>{
  const b=$('go');b.disabled=true;b.textContent='Yüklənir...';
  try{
    const st=STY[$('style').value],src=$('src').value;
    const o={cap:+$('cap').value||0,risk:+$('risk').value||1,lev:Math.max(1,+$('lev').value||1),news:$('news').checked};
    if(o.cap<=0)throw new Error('Kapital 0-dan böyük olmalıdır.');
    let H,E,meta,sym='',warn='';
    if(src==='csv'){
      E=H=parseCsv($('csv').value);
      if(E.length<60)throw new Error('CSV-də ən azı 60 düzgün sətir olmalıdır.');
      meta='CSV | '+st.n;
    }else{
      sym=$('sym').value.toUpperCase().trim();
      if(src==='binance'){
        sym=sym.replace(/[^A-Z0-9]/g,'');
        if(!sym)throw new Error('Aktiv simvolunu yaz (məs. BTCUSDT).');
        [H,E]=await fetchPair('binance',sym,st);
      }else{
        sym=sym.replace(/[^A-Z0-9/.]/g,'');
        if(!sym)throw new Error('Aktiv simvolunu yaz (məs. XAU/USD).');
        [H,E]=await fetchPair('twelve',sym,st);
      }
      meta=`${sym} | ${st.n} (${st.h}/${st.e}) | ${src==='binance'?'Binance':'Twelve Data'}`;
      const last=E[E.length-1].t;
      if(last&&Date.now()-last>3*TFMS[st.e]){
        warn='Son şam '+new Date(last).toLocaleString()+' tarixlidir. Bazar bağlı ola bilər (həftə sonu/tətil), nəticəyə ehtiyatla yanaş.';
      }
    }
    if(H.length<60||E.length<60)throw new Error('Kifayət qədər tarixi data yoxdur.');
    savePrefs();
    const r=analyze(H,E,o,sym);r.bars=E.slice(-90);r.src=src;r.sym=sym;r.tf=st.e;
    render(r,meta,warn,sym);
  }catch(e){const o=$('out');o.innerHTML=`<p class="err">${esc(e.message)}</p>`;o.hidden=false;}
  finally{b.disabled=false;b.textContent='Təhlil et';}
};

loadPrefs();drawJournal();drawApiStatus();
$('ver').textContent='v'+VERSION;
showTab(['analiz','trade','bt','api','jurnal'].includes(LS.get('tab','analiz'))?LS.get('tab','analiz'):'analiz');
if('serviceWorker' in navigator&&location.protocol.startsWith('http'))navigator.serviceWorker.register('sw.js').catch(()=>{});
