'use strict';
/* Ortaq köməkçilər: əməliyyat simulyasiyası, bildiriş, təsdiq pəncərəsi */

/* ---- Simulyasiya (kağız ticarət və backtest üçün EYNİ qaydalar) ----
   TP1-də mövqenin 50%-i bağlanır və stop girişə çəkilir, qalan 50% TP2-yə gedir.
   Eyni şamda həm stop, həm hədəf toxunubsa, stop əvvəl sayılır (mühafizəkar).
   Nəticə R vahidi ilə: stop = -1R. */
const SIM={
  start(sig){
    return{s:sig.side,e:sig.px,sl:sig.sl,tp1:sig.tp1,tp2:sig.tp2,rk:Math.abs(sig.px-sig.sl)||1e-12,stage:0,r:0,done:false,res:null};
  },
  step(p,c){
    if(p.done)return p;
    const s=p.s,adv=x=>s===1?c.h>=x:c.l<=x,adverse=x=>s===1?c.l<=x:c.h>=x,R=x=>s*(x-p.e)/p.rk;
    if(p.stage===0){
      if(adverse(p.sl)){p.done=true;p.r=-1;p.res='sl';return p;}
      if(!adv(p.tp1))return p;
      p.stage=1;p.r=.5*R(p.tp1);
    }
    if(adverse(p.e)){p.done=true;p.res='tp1be';return p;}
    if(adv(p.tp2)){p.done=true;p.r+=.5*R(p.tp2);p.res='tp2';return p;}
    return p;
  },
  close(p,price,res='manual'){
    if(p.done)return p;
    p.r+=(p.stage?.5:1)*p.s*(price-p.e)/p.rk;p.done=true;p.res=res;return p;
  }
};
const RES_LABEL={sl:'Stop (SL)',tp1be:'TP1 + giriş',tp2:'TP2',tp:'Hədəf (TP)',manual:'Əl ilə bağlandı',timeout:'Vaxt bitdi',cancel:'Ləğv olundu'};

/* ---- Bildiriş ---- */
function toast(msg,kind){
  let t=$('toast');
  if(!t){t=document.createElement('div');t.id='toast';t.setAttribute('role','status');document.body.appendChild(t);}
  t.textContent=msg;t.className='toast '+(kind||'');t.hidden=false;
  clearTimeout(toast._t);toast._t=setTimeout(()=>{t.hidden=true;},kind==='err'?9000:5000);
}

/* ---- Təsdiq pəncərəsi ---- */
function askConfirm(o){
  return new Promise(resolve=>{
    const wrap=document.createElement('div');wrap.className='modal';wrap.setAttribute('role','alertdialog');wrap.setAttribute('aria-modal','true');
    const box=document.createElement('div');box.className='modal-box'+(o.danger?' danger':'');
    const h=document.createElement('h3');h.textContent=o.title;box.append(h);
    (o.lines||[]).forEach(l=>{const p=document.createElement('p');p.className='small';p.textContent=l;box.append(p);});
    let inp=null;
    if(o.typed){
      const lb=document.createElement('label');lb.textContent='Davam etmək üçün bu sözü yaz: '+o.typed;
      inp=document.createElement('input');inp.autocomplete='off';inp.autocapitalize='characters';lb.append(inp);box.append(lb);
    }
    const row=document.createElement('div');row.className='row2';
    const no=document.createElement('button');no.type='button';no.className='ghost';no.textContent='Ləğv et';
    const ok=document.createElement('button');ok.type='button';ok.className=o.danger?'danger':'';ok.textContent=o.okText||'Təsdiqlə';
    if(inp){ok.disabled=true;inp.oninput=()=>{ok.disabled=inp.value.trim()!==o.typed;};}
    const done=v=>{wrap.remove();document.removeEventListener('keydown',onKey,true);resolve(v);};
    const onKey=e=>{if(e.key==='Escape'){e.stopPropagation();done(false);}};
    no.onclick=()=>done(false);ok.onclick=()=>done(true);
    document.addEventListener('keydown',onKey,true);
    wrap.addEventListener('click',e=>{if(e.target===wrap)done(false);});
    row.append(no,ok);box.append(row);wrap.append(box);document.body.appendChild(wrap);
    (inp||no).focus();
  });
}
