'use strict';
/* Ticarət: kağız (virtual) əməliyyatlar, təhlükəsizlik limitləri, avtomatik skan */

const MODES={paper:'Kağız',testnet:'Binance Testnet',real:'Binance REAL'};
let MODE='paper'; // hər açılışda kağız rejimi, real/testnet yadda saxlanmır
const modeLabel=()=>MODES[MODE];
const AUTO={on:false,real:false,busy:false,timer:null,log:[],pending:[],wake:null,seen:{}};
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,6);
const dayKey=ts=>new Date(ts).toLocaleDateString('en-CA');

function trades(){try{return JSON.parse(LS.get('tr','[]'));}catch(e){return[];}}
function saveTrades(t){LS.set('tr',JSON.stringify(t.slice(0,300)));}

/* ---- Limitlər ---- */
const SAFE_DEF={loss:3,open:3,day:5,not:50,interval:15,wake:true,watch:'twelve:XAU/USD\nbinance:BTCUSDT'};
function safeCfg(){
  let c={};try{c=JSON.parse(LS.get('safe','{}'));}catch(e){}
  const n=(v,d,lo,hi)=>{v=+v;return isFinite(v)&&v>=lo&&v<=hi?v:d;};
  return{
    loss:n($('sLoss').value,SAFE_DEF.loss,.5,20),open:Math.round(n($('sOpen').value,SAFE_DEF.open,1,10)),
    day:Math.round(n($('sDay').value,SAFE_DEF.day,1,30)),not:n($('sNot').value,SAFE_DEF.not,5,100),
    interval:n($('aInt').value,SAFE_DEF.interval,5,240),wake:$('aWake').checked,watch:$('aWatch').value
  };
}
function loadSafe(){
  let c={};try{c=JSON.parse(LS.get('safe','{}'));}catch(e){}
  const v=(k)=>c[k]!==undefined?c[k]:SAFE_DEF[k];
  $('sLoss').value=v('loss');$('sOpen').value=v('open');$('sDay').value=v('day');$('sNot').value=v('not');
  $('aInt').value=v('interval');$('aWake').checked=!!v('wake');$('aWatch').value=v('watch');
}
function saveSafe(){const c=safeCfg();LS.set('safe',JSON.stringify(c));drawTrade();}

function dayStats(){
  const T=trades(),today=dayKey(Date.now());
  const realized=T.filter(x=>x.st==='closed'&&dayKey(x.t1)===today).reduce((s,x)=>s+(x.pnl||0),0);
  const open=T.filter(x=>x.st==='open'),openRisk=open.reduce((s,x)=>s+(x.amt||0),0);
  const cap=+$('cap').value||0,lim=cap*safeCfg().loss/100;
  return{realized,openRisk,open:open.length,opened:T.filter(x=>dayKey(x.t0)===today).length,lim,worst:realized-openRisk};
}

/* Yeni əməliyyatı bloklayan səbəb (yoxdursa null) */
function guard(sig,mode){
  const S=safeCfg(),T=trades(),cap=+$('cap').value||0;
  if(cap<=0)return'Kapital 0-dan böyük olmalıdır.';
  if(!sig.mult)return'Siqnal yoxdur (GÖZLƏ).';
  if(mode!=='paper'){
    if(sig.side!==1)return'Binance Spot-da SAT (short) yoxdur. Bu siqnalı yalnız kağız rejimdə aça bilərsən.';
    if(sig.src!=='binance'||!/USDT$/.test(sig.sym||''))return'Testnet/real yalnız Binance USDT cütləri üçündür (məs. BTCUSDT).';
  }
  if(T.filter(x=>x.st==='open').length>=S.open)return`Açıq mövqe limiti dolub (${S.open}).`;
  if(T.some(x=>x.st==='open'&&x.sym===sig.sym&&x.mode===mode))return`${sig.sym} üçün artıq açıq əməliyyat var.`;
  if(T.filter(x=>dayKey(x.t0)===dayKey(Date.now())).length>=S.day)return`Günlük əməliyyat limiti dolub (${S.day}).`;
  const d=dayStats();
  if(d.realized<=-d.lim)return`Günlük itki limiti dolub (−${money(d.lim)}). Bu gün yeni əməliyyat yoxdur.`;
  if(d.realized-d.openRisk-sig.riskAmt<-d.lim)return`Bu əməliyyatla ən pis halda günlük itki limiti (−${money(d.lim)}) aşılar. Risk faizini azalt.`;
  const val=mode==='paper'?sig.margin:sig.notional;
  if(val>cap*S.not/100)return`Mövqe dəyəri/marja (${money(val)}) kapitalın ${S.not}%-dən çoxdur. Stop çox dardır və ya risk yüksəkdir.`;
  return null;
}

/* Mövqe dəyəri limiti aşırsa, ölçünü kiçildir (itki yalnız azalır) */
function fit(sig,mode){
  const S=safeCfg(),cap=+$('cap').value||0,val=mode==='paper'?sig.margin:sig.notional,lim=cap*S.not/100;
  if(!(val>lim&&lim>0))return sig;
  const f=lim/val;
  return{...sig,qty:sig.qty*f,riskAmt:sig.riskAmt*f,notional:sig.notional*f,margin:sig.margin*f,gain1:sig.gain1*f,gain2:sig.gain2*f,lots:(sig.lots||0)*f,capped:true};
}

/* ---- Əməliyyat açmaq ---- */
async function openTrade(sig,mode,opts={}){
  sig=fit(sig,mode);
  const why=guard(sig,mode);
  if(why){toast(why,'err');return false;}
  const tr={id:uid(),mode,src:sig.src,sym:sig.sym,tf:sig.tf,side:sig.side,e:sig.px,sl:sig.sl,tp1:sig.tp1,tp2:sig.tp2,
    amt:sig.riskAmt,qty:sig.qty,t0:Date.now(),st:'open',seen:0,p:SIM.start(sig)};
  if(mode!=='paper'){
    try{
      const b=await bnOpen(sig,mode,opts);
      tr.e=b.avg;tr.qty=b.qty;tr.bn=b;
      tr.p=SIM.start({side:1,px:b.avg,sl:sig.sl,tp1:sig.tp1,tp2:sig.tp2});
    }catch(e){toast(e.message,'err');if(e.exposed)AUTO.alarm=e.message;drawTrade();return false;}
  }
  const T=trades();T.unshift(tr);saveTrades(T);drawTrade();
  toast(`${MODES[mode]}: ${sig.sym} ${sig.side===1?'AL':'SAT'} açıldı @ ${fx(tr.e)}${sig.capped?` (mövqe kapitalın ${safeCfg().not}%-i ilə məhdudlaşdırıldı, risk ${money(sig.riskAmt)})`:''}`,'ok');
  return true;
}
async function openFromResult(r){
  if(!r||!r.mult)return;
  const sig={...r,src:r.src,sym:r.sym};
  const btn=$('op');if(btn)btn.disabled=true;
  try{await openTrade(sig,MODE,{});}finally{if(btn)btn.disabled=false;}
}

/* ---- Yeniləmə: açıq əməliyyatlara qarşı yeni şamlar ---- */
async function refreshTrades(){
  const T=trades(),open=T.filter(x=>x.st==='open');
  if(!open.length){drawTrade();return;}
  const cache={};
  for(const t of open){
    try{
      if(t.mode!=='paper'){await bnSync(t);continue;}
      const key=[t.src,t.sym,t.tf].join('|');
      if(!cache[key])cache[key]=await loadSeries(t.src,t.sym,t.tf,t.src==='binance'?1000:500);
      const C=cache[key],tf=TFMS[t.tf];
      C.forEach(c=>{
        if(t.p.done||c.ct<=t.seen)return;
        if(c.ct-tf<t.t0-1)return; // açılış şamı (hələ tam deyil) sayılmır
        SIM.step(t.p,c);t.seen=c.ct;
      });
      if(t.p.done)closePaper(t);
    }catch(e){AUTO.log.unshift(`${t.sym}: yeniləmə xətası: ${e.message}`);}
  }
  saveTrades(T);drawTrade();
}
function closePaper(t){
  t.st='closed';t.res=t.p.res;t.r=t.p.r;t.pnl=t.p.r*t.amt;t.t1=Date.now();
}
async function manualClose(id){
  const T=trades(),t=T.find(x=>x.id===id);if(!t||t.st!=='open')return;
  if(t.mode!=='paper'){toast('Real/testnet əməliyyatı üçün "Hamısını dayandır və bağla" düyməsini istifadə et.','err');return;}
  try{
    const C=await loadSeries(t.src,t.sym,t.tf,2),px=C[C.length-1].c;
    SIM.close(t.p,px,'manual');closePaper(t);saveTrades(T);drawTrade();
  }catch(e){toast(e.message,'err');}
}

/* ---- Skan (avtomatik rejim) ---- */
function parseWatch(){
  return $('aWatch').value.split('\n').map(s=>s.trim()).filter(Boolean).slice(0,6).map(s=>{
    const i=s.indexOf(':'),src=s.slice(0,i).toLowerCase(),sym=s.slice(i+1).trim().toUpperCase();
    if(!['binance','twelve'].includes(src)||!sym)return null;return{src,sym};
  }).filter(Boolean);
}
function alog(m){AUTO.log.unshift(new Date().toLocaleTimeString()+'  '+m);AUTO.log=AUTO.log.slice(0,25);drawAuto();}
async function scanOnce(){
  if(!AUTO.on||AUTO.busy)return;
  AUTO.busy=true;
  try{
    await refreshTrades();
    const st=STY[$('style').value],o={cap:+$('cap').value||0,risk:+$('risk').value||1,lev:Math.max(1,+$('lev').value||1),news:$('news').checked};
    for(const it of parseWatch()){
      if(!AUTO.on)break;
      try{
        const [H,E]=await fetchPair(it.src,it.sym,st);
        const last=E[E.length-1];
        if(last.ct&&Date.now()-last.ct>3*TFMS[st.e]){alog(`${it.sym}: data köhnədir (bazar bağlıdır?), keçildi`);continue;}
        const r=analyze(H,E,o,it.sym);
        if(!r.mult||r.mult!==1){alog(`${it.sym}: ${r.dec}${r.mult===.5?' (yarım siqnal, avtomatik açılmır)':''}`);continue;}
        const key=it.src+it.sym+last.ct;
        if(AUTO.seen[key]){continue;}AUTO.seen[key]=1;
        const sig={...r,src:it.src,sym:it.sym,tf:st.e};
        alog(`${it.sym}: ${r.dec} siqnalı (${r.score}/${r.max})`);
        if(MODE==='paper'||(AUTO.real&&MODE!=='paper')){
          const ok=await openTrade(sig,MODE,{silent:AUTO.real&&MODE!=='paper'});
          alog(ok?`${it.sym}: əməliyyat açıldı`:`${it.sym}: açılmadı (limit/qayda)`);
        }else{
          AUTO.pending.unshift({id:uid(),t:Date.now(),sig});AUTO.pending=AUTO.pending.slice(0,5);
          try{navigator.vibrate&&navigator.vibrate([200,100,200]);}catch(e){}
          alog(`${it.sym}: təsdiqini gözləyir`);
        }
      }catch(e){alog(`${it.sym}: ${e.message}`);}
    }
  }finally{AUTO.busy=false;drawAuto();}
}
async function wakeOn(){try{if(navigator.wakeLock&&safeCfg().wake)AUTO.wake=await navigator.wakeLock.request('screen');}catch(e){}}
function wakeOff(){try{AUTO.wake&&AUTO.wake.release();}catch(e){}AUTO.wake=null;}
document.addEventListener('visibilitychange',()=>{if(AUTO.on&&document.visibilityState==='visible')wakeOn();});
function autoStart(){
  const items=parseWatch();
  if(!items.length){toast('İzlənəcək aktiv siyahısı boşdur. Format: binance:BTCUSDT və ya twelve:XAU/USD','err');$('aOn').checked=false;return;}
  AUTO.on=true;wakeOn();clearInterval(AUTO.timer);
  AUTO.timer=setInterval(scanOnce,safeCfg().interval*60000);
  alog('Avtomatik skan işə düşdü');scanOnce();drawAuto();
}
function autoStop(why){
  AUTO.on=false;AUTO.real=false;clearInterval(AUTO.timer);wakeOff();
  $('aOn').checked=false;$('aReal').checked=false;
  if(why)alog(why);drawAuto();
}

/* ---- UI ---- */
function fmtR(r){return(r>0?'+':'')+r.toFixed(2)+'R';}
function drawTrade(){
  const T=trades(),d=dayStats(),open=T.filter(x=>x.st==='open'),cl=T.filter(x=>x.st==='closed');
  const used=d.lim>0?Math.min(100,Math.max(0,(-d.worst)/d.lim*100)):0;
  $('dayBox').innerHTML=`<div class="rk-grid">
    <div><small>Bu gün nəticə (bağlanmış)</small><b class="${d.realized>=0?'long':'short'}">${d.realized>=0?'+':'−'}${money(Math.abs(d.realized))}</b></div>
    <div><small>Günlük itki limiti</small><b>−${money(d.lim)}</b></div>
    <div><small>Açıq mövqelərin riski</small><b>${money(d.openRisk)}</b></div>
    <div><small>Bu gün açılan</small><b>${d.opened} / ${safeCfg().day}</b></div></div>
    <div class="bar" aria-label="Limitdən istifadə"><i style="width:${used.toFixed(0)}%"></i></div>
    <p class="small">Limit istifadəsi: ${used.toFixed(0)}% (bağlanmış itki + açıq risk). 100% olanda yeni əməliyyat açılmır.</p>`;
  $('modeNote').textContent=MODE==='paper'?'Virtual əməliyyatlar, real pul yoxdur. Qaydaların işləyib-işləmədiyini yoxlamaq üçün ən yaxşı rejimdir.'
    :MODE==='testnet'?'Binance test mühiti: test pulu ilə həqiqi API əməliyyatı. Əvvəlcə bununla yoxla.'
    :'HƏQİQİ PUL. Yalnız Binance Spot, yalnız AL (long) əməliyyatları. Hər əməliyyat təsdiq soruşur.';
  $('modeNote').className='small'+(MODE==='real'?' warn':'');
  $('openList').innerHTML=open.length?open.map(t=>{
    const live=t.p&&t.p.stage?'TP1 vurulub (stop girişdə)':'Açıqdır';
    return`<div class="j"><span>${esc(t.sym)} <b>${t.side===1?'AL':'SAT'}</b> · ${esc(MODES[t.mode])}<br><small>Giriş ${fx(t.e)} · SL ${fx(t.sl)} · TP ${fx(t.tp1)}${t.mode==='paper'?' / '+fx(t.tp2):''}</small></span><span>${live}<br><small>risk ${money(t.amt)}</small></span></div>
    ${t.mode==='paper'?`<div class="jb"><button class="ghost sm" data-close="${t.id}" type="button">Bazar qiymətindən bağla</button></div>`:''}`;
  }).join(''):'<p class="small">Açıq əməliyyat yoxdur.</p>';
  $('openList').querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>manualClose(b.dataset.close));
  const wins=cl.filter(x=>x.pnl>0).length,totR=cl.reduce((s,x)=>s+(x.r||0),0),totP=cl.reduce((s,x)=>s+(x.pnl||0),0);
  $('histStat').innerHTML=cl.length?`<div class="rk-grid"><div><small>Bağlanmış</small><b>${cl.length}</b></div><div><small>Qazanma faizi</small><b>${(wins/cl.length*100).toFixed(0)}%</b></div><div><small>Cəmi R</small><b class="${totR>=0?'long':'short'}">${fmtR(totR)}</b></div><div><small>Cəmi nəticə</small><b class="${totP>=0?'long':'short'}">${totP>=0?'+':'−'}${money(Math.abs(totP))}</b></div></div>`:'<p class="small">Hələ bağlanmış əməliyyat yoxdur.</p>';
  $('histList').innerHTML=cl.slice(0,25).map(t=>`<div class="j"><span>${esc(new Date(t.t1).toLocaleString())}<br>${esc(t.sym)} ${t.side===1?'AL':'SAT'} · ${esc(MODES[t.mode])}</span><span>${esc(RES_LABEL[t.res]||t.res||'')}<br><em class="${t.pnl>=0?'long':'short'}">${t.pnl>=0?'+':'−'}${money(Math.abs(t.pnl||0))} (${fmtR(t.r||0)})</em></span></div>`).join('');
  if(AUTO.alarm){$('alarm').textContent=AUTO.alarm;$('alarm').hidden=false;}else $('alarm').hidden=true;
}
function drawAuto(){
  $('aState').textContent=AUTO.on?`İşləyir (hər ${safeCfg().interval} dəq.)`:'Söndürülüb';
  $('aState').className='chip '+(AUTO.on?'ok':'info');
  const n=parseWatch().length,perDay=Math.round(n*2*1440/safeCfg().interval);
  const tdN=parseWatch().filter(x=>x.src==='twelve').length*2*Math.round(1440/safeCfg().interval);
  $('aEst').textContent=`Təxmini sorğu: gündə ~${perDay}${tdN?` (bunun ${tdN}-i Twelve Data; pulsuz planın gündəlik limiti təxminən 800 ola bilər, yoxla)`:''}. Skan yalnız bu səhifə açıq və ekran oyaq olanda işləyir.`;
  $('aLog').textContent=AUTO.log.join('\n')||'Hələ qeyd yoxdur.';
  $('pend').innerHTML=AUTO.pending.filter(p=>Date.now()-p.t<6e5).map(p=>`<div class="j"><span>${esc(p.sig.sym)} ${p.sig.side===1?'AL':'SAT'}<br><small>Giriş ${fx(p.sig.px)} · SL ${fx(p.sig.sl)}</small></span><span><button class="sm" data-p="${p.id}" type="button">Təsdiqlə və aç</button></span></div>`).join('')||'';
  $('pend').querySelectorAll('[data-p]').forEach(b=>b.onclick=async()=>{
    const p=AUTO.pending.find(x=>x.id===b.dataset.p);if(!p)return;
    AUTO.pending=AUTO.pending.filter(x=>x.id!==p.id);await openTrade(p.sig,MODE,{});drawAuto();
  });
}

/* ---- Hadisələr ---- */
['sLoss','sOpen','sDay','sNot','aInt','aWatch'].forEach(id=>$(id).addEventListener('change',()=>{saveSafe();drawAuto();if(AUTO.on){clearInterval(AUTO.timer);AUTO.timer=setInterval(scanOnce,safeCfg().interval*60000);}}));
$('aWake').onchange=saveSafe;
$('refTr').onclick=async()=>{$('refTr').disabled=true;try{await refreshTrades();}finally{$('refTr').disabled=false;}};
$('clrTr').onclick=async()=>{
  if(await askConfirm({title:'Tarixçəni sil?',lines:['Yalnız bağlanmış əməliyyatlar silinir. Açıq əməliyyatlara toxunulmur.'],okText:'Sil'})){saveTrades(trades().filter(x=>x.st==='open'));drawTrade();}
};
$('mode').onchange=async()=>{
  const v=$('mode').value;
  if(v==='real'){
    const ok=await askConfirm({title:'Həqiqi pulla ticarət',danger:true,okText:'REAL rejimi aktivləşdir',typed:'REAL',
      lines:['Bu rejimdə tətbiq Binance hesabında HƏQİQİ pulla əməliyyat açır.','İtki ola bilər. Yalnız Spot, yalnız AL (long). Əvvəlcə Testnet-də yoxla.']});
    if(!ok){$('mode').value=MODE;return;}
  }
  MODE=v;if(MODE==='paper'){AUTO.real=false;$('aReal').checked=false;}
  drawTrade();if(typeof drawAcct==='function')drawAcct();
  if($('op'))$('op').textContent=`Əməliyyat aç (${modeLabel()})`;
};
$('aOn').onchange=()=>{$('aOn').checked?autoStart():autoStop('Avtomatik skan dayandırıldı');};
$('aReal').onchange=async()=>{
  if(!$('aReal').checked){AUTO.real=false;return;}
  if(MODE==='paper'){toast('Avtomatik real əməliyyat üçün əvvəl Testnet və ya REAL rejimi seç.','err');$('aReal').checked=false;return;}
  const ok=await askConfirm({title:'Tam avtomatik əməliyyat',danger:true,okText:'Aktivləşdir',typed:'AVTO',
    lines:[`Rejim: ${MODES[MODE]}. Siqnal çıxanda tətbiq SƏNDƏN SORUŞMADAN əməliyyat açacaq.`,'Yalnız bu səhifə açıq və ekran oyaq olanda işləyir. Limitlər (günlük itki, max mövqe) hələ də tətbiq olunur.','Hər açılışda bu seçim söndürülür.']});
  AUTO.real=!!ok;$('aReal').checked=!!ok;
};
$('panic').onclick=async()=>{
  const ok=await askConfirm({title:'Hamısını dayandır və bağla?',danger:true,okText:'Dayandır və bağla',
    lines:['Avtomatik rejim söndürülür. Açıq kağız əməliyyatlar bazar qiymətindən bağlanır.','Binance (testnet/real) mövqeləri üçün OCO sifarişləri ləğv olunur və mövqe bazar qiymətindən satılır.']});
  if(!ok)return;
  autoStop('Panik düyməsi: avtomatik rejim dayandırıldı');
  const T=trades();
  for(const t of T.filter(x=>x.st==='open')){
    try{
      if(t.mode==='paper'){const C=await loadSeries(t.src,t.sym,t.tf,2);SIM.close(t.p,C[C.length-1].c,'manual');closePaper(t);}
      else{await bnClose(t);}
    }catch(e){toast(`${t.sym}: ${e.message}`,'err');AUTO.alarm=`${t.sym} bağlanmadı: ${e.message}. Binance tətbiqində əl ilə yoxla!`;}
  }
  saveTrades(T);drawTrade();
};

loadSafe();drawTrade();drawAuto();
