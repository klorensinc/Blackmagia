'use strict';
/* Binance Spot qoşulması: şifrələnmiş açar saxlama, HMAC imza, bakiyyə, market alış + OCO (SL/TP) */

const BNURL={testnet:'https://testnet.binance.vision',real:'https://api.binance.com'};
const BN={creds:{testnet:null,real:null},off:0,offAt:0,info:{}};
const ENC=new TextEncoder(),DEC=new TextDecoder();
const b64=u=>btoa(String.fromCharCode(...new Uint8Array(u)));
const unb64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));

/* ---- Açarların şifrələnməsi: AES-GCM, açar parol + PBKDF2 ilə törədilir ---- */
async function vaultKey(pass,salt){
  const km=await crypto.subtle.importKey('raw',ENC.encode(pass),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:250000,hash:'SHA-256'},km,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function bnStore(env,key,secret,pass){
  if(String(pass).length<8)throw new Error('Şifrə ən azı 8 simvol olmalıdır.');
  if(!/^[A-Za-z0-9]{16,}$/.test(key)||!/^[A-Za-z0-9]{16,}$/.test(secret))throw new Error('API açarı və ya secret düzgün görünmür.');
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const ct=await crypto.subtle.encrypt({name:'AES-GCM',iv},await vaultKey(pass,salt),ENC.encode(JSON.stringify({key,secret})));
  LS.set('bnv_'+env,JSON.stringify({s:b64(salt),i:b64(iv),c:b64(ct)}));
  BN.creds[env]={key,secret};
}
async function bnUnlock(env,pass){
  let v;try{v=JSON.parse(LS.get('bnv_'+env,'null'));}catch(e){}
  if(!v)throw new Error('Bu mühit üçün saxlanmış açar yoxdur.');
  try{
    const pt=await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(v.i)},await vaultKey(pass,unb64(v.s)),unb64(v.c));
    BN.creds[env]=JSON.parse(DEC.decode(pt));
  }catch(e){throw new Error('Şifrə yanlışdır.');}
}
const bnSaved=env=>!!LS.get('bnv_'+env,'');
function bnForget(env){LS.del('bnv_'+env);BN.creds[env]=null;}

/* ---- İmza və sorğu ---- */
async function hmacHex(secret,msg){
  const k=await crypto.subtle.importKey('raw',ENC.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return[...new Uint8Array(await crypto.subtle.sign('HMAC',k,ENC.encode(msg)))].map(x=>x.toString(16).padStart(2,'0')).join('');
}
async function bnTimeOffset(env){
  if(Date.now()-BN.offAt<6e5)return;
  const r=await fetchJson(BNURL[env]+'/api/v3/time',10000);const j=await r.json();
  BN.off=j.serverTime-Date.now();BN.offAt=Date.now();
}
async function bnReq(env,method,path,params={},signed=true){
  const c=BN.creds[env];
  if(signed&&!c)throw new Error('Binance açarı kilidlidir. API bölməsində şifrənlə "Kilidi aç" düyməsinə bas.');
  const p={...params};
  let url,headers={};
  try{
    if(signed){
      await bnTimeOffset(env);
      p.recvWindow=5000;p.timestamp=Date.now()+BN.off;
      const qs=new URLSearchParams(p).toString();
      url=`${BNURL[env]}${path}?${qs}&signature=${await hmacHex(c.secret,qs)}`;headers['X-MBX-APIKEY']=c.key;
    }else url=`${BNURL[env]}${path}?${new URLSearchParams(p).toString()}`;
    const r=await fetch(url,{method,headers});
    let j;try{j=await r.json();}catch(e){j={};}
    if(!r.ok){const e=new Error(`Binance: ${j.msg||r.status}${j.code?' ('+j.code+')':''}`);e.api=true;throw e;}
    return j;
  }catch(e){
    if(e.api)throw e;
    throw new Error('Binance-ə qoşulmaq olmadı. Şəbəkə, bölgə məhdudiyyəti və ya brauzerin sorğunu bloklaması (CORS) ola bilər. Əvvəlcə Testnet ilə yoxla.');
  }
}

/* ---- Dəqiqlik (lot/qiymət addımı) ---- */
const decs=s=>{const t=String(+s);if(t.includes('e-'))return+t.split('e-')[1];const i=t.indexOf('.');return i<0?0:t.length-i-1;};
const floorStep=(v,st)=>(Math.floor(v/st+1e-9)*st).toFixed(decs(st));
const roundTick=(v,tk)=>(Math.round(v/tk)*tk).toFixed(decs(tk));
const floorTick=(v,tk)=>(Math.floor(v/tk+1e-9)*tk).toFixed(decs(tk));
async function bnInfo(env,sym){
  const k=env+sym;if(BN.info[k])return BN.info[k];
  const j=await bnReq(env,'GET','/api/v3/exchangeInfo',{symbol:sym},false);
  const s=j.symbols&&j.symbols[0];if(!s)throw new Error(`Binance-də ${sym} tapılmadı.`);
  const f=n=>(s.filters.find(x=>x.filterType===n)||{});
  const lot=f('LOT_SIZE'),pr=f('PRICE_FILTER'),nt=f('NOTIONAL').minNotional||f('MIN_NOTIONAL').minNotional||0;
  BN.info[k]={base:s.baseAsset,quote:s.quoteAsset,step:+lot.stepSize,minQty:+lot.minQty,tick:+pr.tickSize,minNot:+nt,status:s.status};
  return BN.info[k];
}
async function bnBalance(env,asset='USDT'){
  const j=await bnReq(env,'GET','/api/v3/account');
  const b=(j.balances||[]).find(x=>x.asset===asset);return b?+b.free:0;
}

/* ---- Əməliyyat: market alış + OCO (TP/SL) ---- */
async function bnOpen(sig,env,opts={}){
  if(sig.side!==1)throw new Error('Binance Spot-da yalnız AL (long) mümkündür.');
  const sym=sig.sym,inf=await bnInfo(env,sym);
  if(inf.status!=='TRADING')throw new Error(`${sym} hazırda ticarətə açıq deyil.`);
  const qty=+floorStep(sig.qty,inf.step);
  if(qty<inf.minQty||qty<=0)throw new Error(`Hesablanmış miqdar (${qty}) Binance minimumundan (${inf.minQty}) azdır. Kapitalı artır və ya riski yüksəlt.`);
  const notional=qty*sig.px;
  if(notional<inf.minNot)throw new Error(`Mövqe dəyəri (${notional.toFixed(2)}) Binance minimumundan (${inf.minNot}) azdır.`);
  const free=await bnBalance(env,inf.quote);
  if(free<notional*1.003)throw new Error(`${inf.quote} balansı çatmır: lazım ~${notional.toFixed(2)}, mövcud ${free.toFixed(2)}.`);
  const tp=roundTick(sig.tp1,inf.tick),stop=roundTick(sig.sl,inf.tick),lim=floorTick(sig.sl*0.998,inf.tick);
  if(!opts.silent){
    const ok=await askConfirm({title:env==='real'?'HƏQİQİ PULLA əməliyyat':'Testnet əməliyyatı',danger:env==='real',okText:env==='real'?'Real pulla AL':'Testnetdə AL',
      lines:[`${sym}: market alış, miqdar ${qty} (~${notional.toFixed(2)} ${inf.quote})`,`Stop-loss: ${stop} (limit ${lim})`,`Take-profit: ${tp} (TP1, bütün mövqe)`,`Maksimum itki: ~${money(sig.riskAmt)}`,'Stop və hədəf Binance-də OCO sifarişi kimi qoyulur: tətbiq bağlansa da qalır.']});
    if(!ok)throw new Error('Əməliyyat ləğv edildi.');
  }
  const buy=await bnReq(env,'POST','/api/v3/order',{symbol:sym,side:'BUY',type:'MARKET',quantity:floorStep(qty,inf.step),newOrderRespType:'FULL'});
  const fills=buy.fills||[];
  const gross=fills.reduce((s,f)=>s+ +f.qty,0)||+buy.executedQty,cost=+buy.cummulativeQuoteQty;
  const fee=fills.filter(f=>f.commissionAsset===inf.base).reduce((s,f)=>s+ +f.commission,0);
  const net=+floorStep(gross-fee,inf.step),avg=gross?cost/gross:sig.px;
  const out={symbol:sym,env,qty:net,avg,buyQuote:cost,buyId:buy.orderId,listId:null};
  const flatten=async why=>{
    try{await bnReq(env,'POST','/api/v3/order',{symbol:sym,side:'SELL',type:'MARKET',quantity:floorStep(net,inf.step)});
      const e=new Error(`${why} Mövqe təhlükəsizlik üçün bazar qiymətindən bağlandı.`);throw e;}
    catch(e){if(e.message.includes('bağlandı'))throw e;
      const x=new Error(`DİQQƏT: ${sym} mövqesi AÇIQDIR və qorumasızdır (${why}). Binance tətbiqində dərhal əl ilə stop-loss qoy və ya sat!`);x.exposed=true;throw x;}
  };
  if(!(+tp>avg&&avg>+stop))await flatten(`Giriş qiyməti (${avg.toFixed(inf.tick<1?decs(inf.tick):2)}) stop/hədəf aralığından kənardır.`);
  let lastErr;
  for(let i=0;i<2;i++){
    try{
      const o=await bnReq(env,'POST','/api/v3/orderList/oco',{symbol:sym,side:'SELL',quantity:floorStep(net,inf.step),aboveType:'LIMIT_MAKER',abovePrice:tp,belowType:'STOP_LOSS_LIMIT',belowStopPrice:stop,belowPrice:lim,belowTimeInForce:'GTC'});
      out.listId=o.orderListId;break;
    }catch(e){lastErr=e;}
  }
  if(out.listId===null)await flatten('OCO (stop/hədəf) sifarişi qoyulmadı: '+(lastErr&&lastErr.message)+'.');
  return out;
}

/* ---- Vəziyyət sinxronizasiyası: OCO nəticəsini oxuyub əməliyyatı bağlayır ---- */
async function bnSync(t){
  const b=t.bn;if(!b||b.listId===null)return;
  const L=await bnReq(b.env,'GET','/api/v3/orderList',{orderListId:b.listId});
  if(L.listStatusType!=='ALL_DONE')return;
  let filled=null;
  for(const o of L.orders||[]){
    const x=await bnReq(b.env,'GET','/api/v3/order',{symbol:b.symbol,orderId:o.orderId});
    if(x.status==='FILLED'){filled=x;break;}
  }
  t.st='closed';t.t1=Date.now();
  if(!filled){t.res='cancel';t.pnl=0;t.r=0;AUTO.alarm=`${b.symbol}: OCO sifarişi ləğv olunub, mövqeni Binance-də yoxla.`;return;}
  const sell=+filled.cummulativeQuoteQty,est=sell*0.001; // təxmini satış komissiyası
  t.pnl=sell-b.buyQuote-est;t.r=t.amt?t.pnl/t.amt:0;
  t.res=filled.type==='LIMIT_MAKER'?'tp':'sl';
}
/* Əl ilə / panik: OCO ləğv + bazar qiymətindən satış */
async function bnClose(t){
  const b=t.bn;if(!b)throw new Error('Binance məlumatı yoxdur.');
  const inf=await bnInfo(b.env,b.symbol);
  if(b.listId!==null){try{await bnReq(b.env,'DELETE','/api/v3/orderList',{symbol:b.symbol,orderListId:b.listId});}catch(e){
    // artıq icra olunubsa sinxronizasiya bağlayar
    await bnSync(t);if(t.st==='closed')return;throw e;}}
  const s=await bnReq(b.env,'POST','/api/v3/order',{symbol:b.symbol,side:'SELL',type:'MARKET',quantity:floorStep(b.qty,inf.step),newOrderRespType:'FULL'});
  const sell=+s.cummulativeQuoteQty;
  t.st='closed';t.t1=Date.now();t.res='manual';t.pnl=sell-b.buyQuote-sell*0.001;t.r=t.amt?t.pnl/t.amt:0;
}

/* ---- UI ---- */
function bnEnvSel(){return $('bnEnv').value;}
function drawBnStatus(){
  ['testnet','real'].forEach(env=>{
    const el=$('bnSt_'+env);if(!el)return;
    const saved=bnSaved(env),open=!!BN.creds[env];
    el.textContent=!saved?'Açar yoxdur':open?'Açıqdır (bu sessiya)':'Şifrələnib, kilidli';
    el.className='chip '+(open?'ok':saved?'warnc':'info');
  });
}
async function drawAcct(){
  const box=$('acct');
  if(MODE==='paper'){box.textContent='Virtual kapital: Analiz tabındakı "Kapital" dəyəri.';return;}
  if(!BN.creds[MODE]){box.textContent='Açar kilidlidir. API bölməsində Binance açarını əlavə et / kilidi aç.';return;}
  box.textContent='Balans yoxlanılır...';
  try{box.textContent=`USDT balansı (${MODES[MODE]}): ${(await bnBalance(MODE)).toFixed(2)}`;}
  catch(e){box.textContent=e.message;}
}
$('acctBtn').onclick=drawAcct;
$('bnSave').onclick=async()=>{
  const m=$('bnMsg'),env=bnEnvSel();
  try{
    m.className='small';m.textContent='Şifrələnir...';
    await bnStore(env,$('bnKey').value.trim(),$('bnSecret').value.trim(),$('bnPass').value);
    $('bnKey').value=$('bnSecret').value='';m.textContent='Açar şifrələnib saxlandı və bu sessiya üçün açıldı.';m.className='small okc';
  }catch(e){m.textContent=e.message;m.className='small err';}
  drawBnStatus();drawAcct();
};
$('bnUnlock').onclick=async()=>{
  const m=$('bnMsg'),env=bnEnvSel();
  try{m.className='small';m.textContent='Açılır...';await bnUnlock(env,$('bnPass').value);m.textContent='Kilid açıldı.';m.className='small okc';$('bnPass').value='';}
  catch(e){m.textContent=e.message;m.className='small err';}
  drawBnStatus();drawAcct();
};
$('bnDel').onclick=async()=>{
  const env=bnEnvSel();
  if(await askConfirm({title:'Açarı sil?',lines:['Bu cihazdan Binance '+env+' açarı silinir. Binance hesabında açarı ayrıca ləğv etmək də məsləhətdir.'],okText:'Sil'})){bnForget(env);$('bnMsg').textContent='Açar silindi.';drawBnStatus();drawAcct();}
};
$('bnTest').onclick=async()=>{
  const m=$('bnMsg'),env=bnEnvSel();
  try{m.className='small';m.textContent='Yoxlanılır...';const b=await bnBalance(env);m.textContent=`Qoşulma uğurludur ✓ USDT balansı: ${b.toFixed(2)}`;m.className='small okc';}
  catch(e){m.textContent=e.message;m.className='small err';}
};
drawBnStatus();drawAcct();
