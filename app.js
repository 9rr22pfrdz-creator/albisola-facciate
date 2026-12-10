/* Facciate di Albisola — app a pagina singola. Nessun codice segreto qui: il token resta in localStorage. */
(function(){
'use strict';
const OWNER='9rr22pfrdz-creator', REPO='albisola-facciate-foto', BRANCH='main';
const R=OWNER+'/'+REPO;
const TOKEN_KEY='alb_gh_token', CACHE_KEY='alb_cache_v2';
const MAXPX=1600, QUALITY=0.8;
const COLORS={done:'#2fbf5b',photo:'#f0b429',todo:'#ef5b45'};
const STEP=20, KX=79630.2, KY=110574.0;
const $=id=>document.getElementById(id);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const lsGet=(k,d)=>{try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v)}catch(e){return d}};
const lsSet=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}};
const getToken=()=>{try{return localStorage.getItem(TOKEN_KEY)||''}catch(e){return ''}};

/* ---------- toast / banner ---------- */
let toastT;
function toast(msg,ms=2600){const t=$('toast');t.textContent=msg;t.classList.add('show');clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove('show'),ms)}
function updateBanner(){
  const b=$('banner');const n=queueItems.length;const off=!navigator.onLine;
  let msg='';
  if(off) msg='Sei offline'+(n?`: ${n} ${n===1?'elemento':'elementi'} in coda, partiranno quando torna la rete.`:'. Le foto che carichi vanno in coda.');
  else if(n) msg=`${n} ${n===1?'elemento':'elementi'} in coda${queueBusy?' (invio in corso…)':''}. Tocca ⚙︎ per riprovare.`;
  b.hidden=!msg;b.textContent=msg;
}

/* ---------- IndexedDB ---------- */
let dbp;
function db(){
  if(!dbp) dbp=new Promise((res,rej)=>{
    const rq=indexedDB.open('albisola-facciate',1);
    rq.onupgradeneeded=()=>{const d=rq.result;d.createObjectStore('queue',{keyPath:'id',autoIncrement:true});d.createObjectStore('imgs',{keyPath:'sha'})};
    rq.onsuccess=()=>res(rq.result);rq.onerror=()=>rej(rq.error);
  });
  return dbp;
}
async function tx(store,mode,fn){
  const d=await db();
  return new Promise((res,rej)=>{
    const t=d.transaction(store,mode);const s=t.objectStore(store);let out;
    const r=fn(s); if(r&&r.onsuccess!==undefined){r.onsuccess=()=>{out=r.result}}
    t.oncomplete=()=>res(out);t.onerror=()=>rej(t.error);t.onabort=()=>rej(t.error);
  });
}
const qAll=()=>tx('queue','readonly',s=>s.getAll());
const qPut=it=>tx('queue','readwrite',s=>s.put(it));
const qDel=id=>tx('queue','readwrite',s=>s.delete(id));
const imgGet=sha=>tx('imgs','readonly',s=>s.get(sha));
const imgPut=(sha,blob)=>tx('imgs','readwrite',s=>s.put({sha,blob}));
let queueItems=[];
async function refreshQueue(){try{queueItems=(await qAll()).sort((a,b)=>a.id-b.id);for(const q of queueItems){if(!q.eid&&q.facadeId){q.eid=q.facadeId;q.role=q.role||'extra'}}}catch(e){queueItems=[]}updateBanner();renderQueueList()}

/* ---------- EXIF (GPS, direzione) ---------- */
function parseExif(buf){
  try{
    const v=new DataView(buf);if(v.getUint16(0)!==0xFFD8)return {};
    let off=2;
    while(off+10<v.byteLength){
      const mk=v.getUint16(off),len=v.getUint16(off+2);
      if(mk===0xFFE1&&v.getUint32(off+4)===0x45786966)return parseTiff(v,off+10);
      if((mk&0xFF00)!==0xFF00)break;off+=2+len;
    }
  }catch(e){}
  return {};
}
function parseTiff(v,s){
  const le=v.getUint16(s)===0x4949;
  const u16=o=>v.getUint16(o,le),u32=o=>v.getUint32(o,le);
  const SZ={1:1,2:1,3:2,4:4,5:8,7:1,9:4,10:8};
  function ifd(o){
    const n=u16(o),t={};
    for(let i=0;i<n;i++){
      const e=o+2+i*12,tag=u16(e),type=u16(e+2),cnt=u32(e+4),size=(SZ[type]||1)*cnt;
      t[tag]={type,cnt,off:size<=4?e+8:s+u32(e+8)};
    }
    return t;
  }
  const rat=(e,i=0)=>{const d=u32(e.off+8*i+4);return d?u32(e.off+8*i)/d:0};
  const asc=e=>{let r='';for(let i=0;i<e.cnt-1;i++)r+=String.fromCharCode(v.getUint8(e.off+i));return r};
  const t0=ifd(s+u32(s+4));const out={};
  if(t0[0x8769]){const ex=ifd(s+u32(t0[0x8769].off));if(ex[0x9003])out.takenAt=asc(ex[0x9003])}
  if(t0[0x8825]){
    const g=ifd(s+u32(t0[0x8825].off));
    if(g[2]&&g[4]){
      const dms=e=>rat(e,0)+rat(e,1)/60+rat(e,2)/3600;
      let lat=dms(g[2]),lng=dms(g[4]);
      if(g[1]&&asc(g[1])==='S')lat=-lat;if(g[3]&&asc(g[3])==='W')lng=-lng;
      if(isFinite(lat)&&isFinite(lng)&&(lat||lng)){out.gps={lat:+lat.toFixed(6),lng:+lng.toFixed(6)};if(g[6])out.gps.alt=+rat(g[6]).toFixed(1)}
    }
    if(g[17]){const h=rat(g[17]);if(isFinite(h)){out.heading=+h.toFixed(1);if(g[16])out.headingRef=asc(g[16])}}
  }
  return out;
}
async function readExif(file){try{return parseExif(await file.slice(0,262144).arrayBuffer())}catch(e){return {}}}

/* ---------- compressione ---------- */
function loadImg(file){return new Promise((res,rej)=>{const u=URL.createObjectURL(file);const i=new Image();i.onload=()=>{res({img:i,url:u})};i.onerror=()=>{URL.revokeObjectURL(u);rej(new Error('Immagine non leggibile'))};i.src=u})}
async function compress(file){
  let src,w,h,cleanup=()=>{};
  try{src=await createImageBitmap(file,{imageOrientation:'from-image'});w=src.width;h=src.height;cleanup=()=>src.close&&src.close()}
  catch(e){const r=await loadImg(file);src=r.img;w=src.naturalWidth;h=src.naturalHeight;cleanup=()=>URL.revokeObjectURL(r.url)}
  const sc=Math.min(1,MAXPX/Math.max(w,h));const cw=Math.round(w*sc),ch=Math.round(h*sc);
  const c=document.createElement('canvas');c.width=cw;c.height=ch;const x=c.getContext('2d');
  x.fillStyle='#fff';x.fillRect(0,0,cw,ch);x.drawImage(src,0,0,cw,ch);cleanup();
  const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',QUALITY));
  c.width=c.height=0;
  if(!blob)throw new Error('Compressione fallita');
  return {blob,w:cw,h:ch};
}
const blobToB64=b=>new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(String(r.result).split(',')[1]);r.onerror=()=>rej(r.error);r.readAsDataURL(b)});
const utf8b64=s=>{const b=new TextEncoder().encode(s);let bin='';for(let i=0;i<b.length;i++)bin+=String.fromCharCode(b[i]);return btoa(bin)};
const b64utf8=s=>{const bin=atob(s.replace(/\n/g,''));const b=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)b[i]=bin.charCodeAt(i);return new TextDecoder().decode(b)};

/* ---------- GitHub REST ---------- */
async function gh(method,path,body,extra){
  const tok=getToken();if(!tok){const e=new Error('Nessun codice');e.noToken=true;throw e}
  let r;
  try{
    r=await fetch('https://api.github.com'+path,{method,cache:'no-store',headers:Object.assign({Authorization:'Bearer '+tok,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},body?{'Content-Type':'application/json'}:{},extra||{}),body:body?JSON.stringify(body):undefined});
  }catch(e){const er=new Error('Rete non raggiungibile');er.offline=true;throw er}
  return r;
}
async function ghJson(method,path,body){const r=await gh(method,path,body);let j=null;try{j=await r.json()}catch(e){}return {status:r.status,ok:r.ok,json:j}}
function httpErr(r,what){const e=new Error((what||'Errore GitHub')+' ('+r.status+(r.json&&r.json.message?': '+r.json.message:'')+')');e.status=r.status;return e}
const nowIso=()=>new Date().toISOString();


/* ---------- modello dati ---------- */
const STREETS=[];const SMAP=new Map();
const REQ_REMOTE=new Map();       // id -> {id,name,requested}
const PF=new Map();               // idStrada -> {sha,doc}  (file punti nel repo)
const FREE_REMOTE=new Map();      // id -> meta libero
let REMOTE={};                    // id -> {photos:[{path,sha,role}], metas:{...}}
const CACHE=lsGet(CACHE_KEY,{req:null,reqSha:null,pf:{},free:{},photos:{},scatti:{}});
const PTS=new Map(), FREE=new Map();let PLIST=[],REQ=new Map(),LEGACY=0;
const metaPath=id=>id.startsWith('libero-')?`data/punti-liberi/${id}.json`:`data/scatti/${id}.json`;
function saveCache(){lsSet(CACHE_KEY,CACHE)}

function gen(st,step=STEP){   // identico a tools/genera_punti.py
  const pts=[];let n=0;
  st.lines.forEach((line,li)=>{
    const xy=line.map(p=>[p[0]*KX,p[1]*KY]);const cum=[0];
    for(let i=1;i<xy.length;i++)cum.push(cum[i-1]+Math.hypot(xy[i][0]-xy[i-1][0],xy[i][1]-xy[i-1][1]));
    const L=cum[cum.length-1];if(L<8)return;
    const k=Math.max(1,Math.floor(L/step+0.5));
    const at=s=>{s=Math.max(0,Math.min(L,s));let i=1;while(i<cum.length-1&&cum[i]<s)i++;const seg=(cum[i]-cum[i-1])||1e-9,t=(s-cum[i-1])/seg;return [xy[i-1][0]+(xy[i][0]-xy[i-1][0])*t,xy[i-1][1]+(xy[i][1]-xy[i-1][1])*t]};
    for(let i=0;i<k;i++){
      const s=(i+0.5)*L/k,p=at(s),a=at(s-3),b=at(s+3);
      const h=(Math.atan2(b[0]-a[0],b[1]-a[1])*180/Math.PI+360)%360;
      n++;pts.push({id:`${st.id}-${n}`,n,c:[+(p[0]/KX).toFixed(6),+(p[1]/KY).toFixed(6)],h:Math.floor(h+0.5)%360,s:li});
    }
  });
  return pts;
}
function effectiveReq(){
  const m=new Map(REQ_REMOTE);
  for(const q of queueItems){if(q.type!=='strada')continue;if(q.on)m.set(q.streetId,{id:q.streetId,name:q.name,requested:q.requestedAt||nowIso(),pending:true});else m.delete(q.streetId)}
  return m;
}
function effectiveFree(){
  const m=new Map();
  for(const [id,f] of FREE_REMOTE)m.set(id,Object.assign({},f));
  for(const q of queueItems){
    if(q.type==='libero-crea'&&!m.has(q.eid))m.set(q.eid,Object.assign({},q.base,{pending:true}));
    if(q.type==='meta'&&m.has(q.eid)){const f=m.get(q.eid);if(q.patch.title!==undefined)f.title=q.patch.title;if(q.patch.note!==undefined)f.note=q.patch.note}
  }
  return m;
}
function rebuild(){
  REQ=effectiveReq();PTS.clear();PLIST=[];
  for(const [sid,r] of REQ){
    const st=SMAP.get(sid);if(!st)continue;
    const pf=PF.get(sid);const pts=pf&&pf.doc&&pf.doc.points?pf.doc.points:gen(st);
    for(const p of pts){const o={kind:'s',id:p.id,n:p.n,street:sid,sname:st.name,c:p.c,h:p.h,cll:L.latLng(p.c[1],p.c[0]),orfano:!!p.orfano};PTS.set(o.id,o);PLIST.push(o)}
  }
  FREE.clear();
  for(const [id,f] of effectiveFree()){FREE.set(id,{kind:'f',id,title:f.title||'',note:f.note||'',c:[f.coordinates.lng,f.coordinates.lat],cll:L.latLng(f.coordinates.lat,f.coordinates.lng),pending:!!f.pending,created:f.created})}
  updateProgress();redraw();
}
function rolesOf(id){
  const s=new Set();
  const r=REMOTE[id];if(r)for(const p of r.photos)s.add(p.role);
  for(const q of queueItems)if(q.type==='photo'&&q.eid===id)s.add(q.role);
  return s;
}
function stateOf(id){
  const e=PTS.get(id)||FREE.get(id);if(!e)return 'todo';
  const r=rolesOf(id);
  if(e.kind==='f')return r.size?'done':'todo';
  if(r.has('avanti')&&r.has('indietro'))return 'done';
  return r.size?'photo':'todo';
}
function streetProgress(sid){
  let total=0,full=0,part=0,photos=0;
  for(const p of PLIST){if(p.street!==sid)continue;total++;const s=stateOf(p.id);if(s==='done')full++;else if(s==='photo')part++;
    const r=REMOTE[p.id];photos+=(r?r.photos.length:0)}
  return {total,full,part,photos};
}
function updateProgress(){
  let total=0,full=0;for(const p of PLIST){total++;if(stateOf(p.id)==='done')full++}
  $('prog').textContent=REQ.size?`${full}/${total} punti${FREE.size?` · ${FREE.size} liberi`:''}`:(FREE.size?`${FREE.size} punti liberi`:'Nessuna strada scelta');
  $('btnStrade').textContent=`Strade (${REQ.size})`;
}

/* ---------- JSON su GitHub con retry su conflitto sha ---------- */
async function updateJson(path,initFn,mutator,msg){
  let last;
  for(let a=0;a<6;a++){
    const g=await ghJson('GET',`/repos/${R}/contents/${path}?ref=${BRANCH}`);
    let obj,sha=null;
    if(g.status===200){sha=g.json.sha;try{obj=JSON.parse(b64utf8(g.json.content))}catch(e){obj=initFn()}}
    else if(g.status===404)obj=initFn();
    else throw httpErr(g,'Lettura dati');
    mutator(obj);if(obj.updated!==undefined||true)obj.updated=nowIso();
    const body={message:msg||('Aggiorna '+path),content:utf8b64(JSON.stringify(obj,null,1)),branch:BRANCH};if(sha)body.sha=sha;
    const p=await ghJson('PUT',`/repos/${R}/contents/${path}`,body);
    if(p.ok)return {obj,sha:p.json.content.sha};
    last=p;
    if(p.status===409||p.status===422){await sleep(300+Math.random()*500*(a+1));continue}
    throw httpErr(p,'Salvataggio');
  }
  throw httpErr(last,'Conflitto (troppi tentativi)');
}
function baseMeta(id){
  const f=FREE.get(id),p=PTS.get(id);
  if(id.startsWith('libero-'))return {id,kind:'libero',title:f?f.title:'',note:f?f.note:'',coordinates:f?{lat:f.c[1],lng:f.c[0]}:null,photos:[],created:nowIso(),updated:nowIso()};
  return {id,kind:'scatto',street:p?p.street:null,streetName:p?p.sname:null,n:p?p.n:null,coordinates:p?{lat:p.c[1],lng:p.c[0]}:null,heading:p?p.h:null,notes:'',photos:[],created:nowIso(),updated:nowIso()};
}

/* ---------- sincronizzazione ---------- */
function roleOfFile(f){const m=/-(avanti|indietro|extra|foto)-[a-z0-9]{3,6}\.\w+$/i.exec(f);return m?m[1].toLowerCase():'extra'}
async function fetchBlobJson(sha){const b=await ghJson('GET',`/repos/${R}/git/blobs/${sha}`);if(!b.ok)throw httpErr(b);return JSON.parse(b64utf8(b.json.content))}
function setSync(t){$('syncInfo').textContent=t}
let syncing=false;
async function syncRemote(manual){
  if(!getToken()||syncing)return;
  if(!navigator.onLine){if(manual)toast('Sei offline');return}
  syncing=true;setSync('Sincronizzo…');
  try{
    const r=await ghJson('GET',`/repos/${R}/git/trees/${BRANCH}?recursive=1`);
    if(r.status===401){setSync('Codice non valido o scaduto. Creane uno nuovo.');return}
    if(r.status===404||r.status===409){setSync('Repository vuoto o non raggiungibile: controlla il codice.');return}
    if(!r.ok)throw httpErr(r,'Sincronizzazione');
    const photos={},shas={};let legacy=0;
    for(const e of r.json.tree){
      if(e.type!=='blob')continue;
      let m=/^foto\/([^/]+)\/([^/]+\.(?:jpe?g|png|webp))$/i.exec(e.path);
      if(m){if(/^centro-\d+$/.test(m[1])){legacy++;continue}(photos[m[1]]||(photos[m[1]]=[])).push({path:e.path,sha:e.sha,role:roleOfFile(m[2])});continue}
      if(/^data\/(strade-richieste|punti\/[^/]+|punti-liberi\/[^/]+|scatti\/[^/]+)\.json$/.test(e.path))shas[e.path]=e.sha;
    }
    LEGACY=legacy;
    for(const k of Object.keys(photos))photos[k].sort((a,b)=>a.path<b.path?1:-1);
    REMOTE={};for(const id of Object.keys(photos))REMOTE[id]={photos:photos[id]};
    for(const p of Object.keys(shas)){if(p.startsWith('data/scatti/')){const id=p.slice(12,-5);(REMOTE[id]||(REMOTE[id]={photos:[]})).metaSha=shas[p]}}
    CACHE.photos=photos;
    // richieste
    const rp='data/strade-richieste.json';
    if(shas[rp]){
      if(CACHE.reqSha!==shas[rp]){CACHE.req=await fetchBlobJson(shas[rp]);CACHE.reqSha=shas[rp]}
    }else{CACHE.req={streets:[]};CACHE.reqSha=null}
    REQ_REMOTE.clear();for(const s of (CACHE.req.streets||[]))REQ_REMOTE.set(s.id,s);
    // file punti delle strade richieste
    const pfNew={};
    for(const sid of REQ_REMOTE.keys()){
      const p=`data/punti/${sid}.json`;if(!shas[p])continue;
      const c=CACHE.pf[sid];
      pfNew[sid]=(c&&c.sha===shas[p])?c:{sha:shas[p],doc:await fetchBlobJson(shas[p])};
    }
    CACHE.pf=pfNew;PF.clear();for(const [k,v] of Object.entries(pfNew))PF.set(k,v);
    // punti liberi
    const freeNew={};
    for(const p of Object.keys(shas)){
      if(!p.startsWith('data/punti-liberi/'))continue;const id=p.slice(18,-5);const c=CACHE.free[id];
      freeNew[id]=(c&&c.sha===shas[p])?c:{sha:shas[p],meta:await fetchBlobJson(shas[p])};
    }
    CACHE.free=freeNew;FREE_REMOTE.clear();for(const [k,v] of Object.entries(freeNew))FREE_REMOTE.set(k,v.meta);
    saveCache();rebuild();if(SELP)renderSheet();if(!$('lists').hidden)renderLists();
    setSync('Aggiornato '+new Date().toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'})+` · ${REQ_REMOTE.size} strade, ${FREE_REMOTE.size} punti liberi`+(legacy?` · ${legacy} foto delle vecchie facciate conservate (non mostrate)`:''));
  }catch(e){setSync(e.offline?'Offline: uso gli ultimi dati salvati.':('Errore: '+e.message))}
  finally{syncing=false}
}
function loadFromCache(){
  if(CACHE.req)for(const s of (CACHE.req.streets||[]))REQ_REMOTE.set(s.id,s);
  for(const [k,v] of Object.entries(CACHE.pf||{}))PF.set(k,v);
  for(const [k,v] of Object.entries(CACHE.free||{}))FREE_REMOTE.set(k,v.meta);
  REMOTE={};for(const [id,ph] of Object.entries(CACHE.photos||{}))REMOTE[id]={photos:ph};
}

/* ---------- coda ---------- */
let queueBusy=false;
const tsName=()=>new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z')+'-';
const rnd=()=>Math.random().toString(36).slice(2,6).padEnd(4,'x');
async function enqueue(it){it.ts=Date.now();it.tries=0;await qPut(it);await refreshQueue();rebuild()}
async function processQueue(manual){
  if(queueBusy)return;
  if(!getToken()){if(manual)toast('Serve il codice di accesso');return}
  if(!navigator.onLine){updateBanner();return}
  queueBusy=true;updateBanner();let okCount=0,failed=0;
  try{
    const attempted=new Set();let stop=false;
    while(!stop){
    await refreshQueue();
    const todo=queueItems.filter(q=>!attempted.has(q.id));
    if(!todo.length)break;
    for(const it of todo){
      attempted.add(it.id);
      try{
        if(it.type==='photo')await doPhoto(it);else if(it.type==='meta')await doMeta(it);
        else if(it.type==='strada')await doStrada(it);else if(it.type==='libero-crea')await doLiberoCrea(it);
        await qDel(it.id);okCount++;
      }catch(e){
        if(e.offline||e.noToken){stop=true;break}
        failed++;it.tries=(it.tries||0)+1;it.error=e.message;await qPut(it);
        if(e.status===401||e.status===403){toast('Codice non valido, scaduto o senza permessi');stop=true;break}
      }
    }
    }
  }finally{queueBusy=false;await refreshQueue()}
  rebuild();if(SELP)renderSheet();
  if(okCount&&!failed)toast(okCount===1?'Salvato ✓':`${okCount} elementi salvati ✓`);
  else if(failed)toast('Qualcosa non è andato: riprovo più tardi');
}
async function doPhoto(it){
  if(!it.path){it.path=`foto/${it.eid}/${tsName()}${it.role}-${rnd()}.jpg`;await qPut(it)}
  if(!it.committed){
    const content=await blobToB64(it.blob);
    const r=await ghJson('PUT',`/repos/${R}/contents/${it.path}`,{message:`Foto ${it.eid} (${it.role})`,content,branch:BRANCH});
    if(r.ok){it.sha=r.json.content.sha}
    else if(r.status===422){/* esiste già: tentativo precedente riuscito */}
    else throw httpErr(r,'Caricamento foto');
    it.committed=true;await qPut(it);
  }
  const rec={file:it.path,role:it.role,uploaded:nowIso(),source:it.source,width:it.w,height:it.h,bytes:it.blob.size,originalName:it.originalName||null,takenAt:it.exif.takenAt||null,gps:it.exif.gps||null,heading:it.exif.heading!=null?it.exif.heading:null,headingRef:it.exif.headingRef||null};
  await updateJson(metaPath(it.eid),()=>baseMeta(it.eid),m=>{m.photos=m.photos||[];if(!m.photos.some(p=>p.file===it.path))m.photos.push(rec)},`Metadati ${it.eid}`);
  const r2=REMOTE[it.eid]||(REMOTE[it.eid]={photos:[]});
  if(it.sha&&!r2.photos.some(p=>p.path===it.path)){r2.photos.unshift({path:it.path,sha:it.sha,role:it.role});try{await imgPut(it.sha,it.blob)}catch(e){}}
  CACHE.photos[it.eid]=r2.photos;saveCache();
}
async function doMeta(it){await updateJson(metaPath(it.eid),()=>baseMeta(it.eid),m=>{Object.assign(m,it.patch)},`Metadati ${it.eid}`);
  if(it.eid.startsWith('libero-')){const f=FREE_REMOTE.get(it.eid);if(f)Object.assign(f,it.patch)}}
async function doLiberoCrea(it){
  const {obj}=await updateJson(metaPath(it.eid),()=>Object.assign({photos:[]},it.base),()=>{},`Nuovo punto ${it.eid}`);
  FREE_REMOTE.set(it.eid,obj);CACHE.free[it.eid]={sha:null,meta:obj};saveCache();
}
async function doStrada(it){
  await updateJson('data/strade-richieste.json',()=>({v:1,streets:[]}),m=>{
    m.streets=m.streets||[];const i=m.streets.findIndex(s=>s.id===it.streetId);
    if(it.on){if(i<0)m.streets.push({id:it.streetId,name:it.name,requested:it.requestedAt||nowIso()})}
    else if(i>=0)m.streets.splice(i,1);
  },it.on?`Richiesta strada ${it.name}`:`Tolta strada ${it.name}`);
  if(it.on){
    REQ_REMOTE.set(it.streetId,{id:it.streetId,name:it.name,requested:it.requestedAt});
    const st=SMAP.get(it.streetId);const path=`data/punti/${it.streetId}.json`;
    const g=await ghJson('GET',`/repos/${R}/contents/${path}?ref=${BRANCH}`);
    if(g.status===404&&st){
      const doc={v:1,street:st.id,name:st.name,step:STEP,generated:'app',updated:nowIso(),points:gen(st)};
      const p=await ghJson('PUT',`/repos/${R}/contents/${path}`,{message:`Punti ${st.id} (app)`,content:utf8b64(JSON.stringify(doc,null,1)),branch:BRANCH});
      if(p.ok){PF.set(st.id,{sha:p.json.content.sha,doc});CACHE.pf[st.id]={sha:p.json.content.sha,doc}}
      else if(p.status!==422)throw httpErr(p,'Creazione punti');
    }else if(g.status===200){const doc=JSON.parse(b64utf8(g.json.content));PF.set(it.streetId,{sha:g.json.sha,doc});CACHE.pf[it.streetId]={sha:g.json.sha,doc}}
    else if(g.status!==404)throw httpErr(g,'Lettura punti');
  }else{REQ_REMOTE.delete(it.streetId)}
  CACHE.req={streets:[...REQ_REMOTE.values()]};CACHE.reqSha=null;saveCache();
}

/* ---------- mappa ---------- */
let map,canvas,ctx,baseOSM,baseSat,satOn=false,meDot,todoOnly=false,SELP=null,SELS=null,drawn=[],addMode=false,addMarker=null,pendingRole=null;
function initMap(){
  map=L.map('map',{zoomControl:false,zoomAnimation:false,fadeAnimation:false,markerZoomAnimation:false,maxZoom:21,minZoom:14,tap:true,preferCanvas:true,attributionControl:true}).setView([44.3308,8.5115],16);
  baseOSM=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxNativeZoom:19,maxZoom:21,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(map);
  baseSat=L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxNativeZoom:19,maxZoom:21,attribution:'Immagini © Esri, Maxar, Earthstar Geographics'});
  canvas=document.createElement('canvas');canvas.id='facLayer';map.getContainer().appendChild(canvas);ctx=canvas.getContext('2d');
  map.on('move zoom resize moveend zoomend',schedule);
  map.on('click',onMapClick);
}
let rq=0;function schedule(){if(!rq)rq=requestAnimationFrame(()=>{rq=0;draw()})}
function redraw(){schedule()}
const visibleP=p=>!todoOnly||stateOf(p.id)!=='done';
function strokeLine(ln,w,color){ctx.beginPath();ln.forEach((c,i)=>{const q=c._q;i?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y)});ctx.strokeStyle=color;ctx.lineWidth=w;ctx.stroke()}
function draw(){
  if(!map||!ctx)return;
  const size=map.getSize(),dpr=window.devicePixelRatio||1;
  if(canvas.width!==Math.round(size.x*dpr)||canvas.height!==Math.round(size.y*dpr)){canvas.width=Math.round(size.x*dpr);canvas.height=Math.round(size.y*dpr);canvas.style.width=size.x+'px';canvas.style.height=size.y+'px'}
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,size.x,size.y);
  const z=map.getZoom(),pad=60;
  const b=map.getBounds().pad(0.15);
  ctx.lineCap='round';ctx.lineJoin='round';
  // rete stradale
  const pass=[[],[],[]]; // normali, richieste, selezionata
  for(const st of STREETS){
    if(!b.intersects(st.bb))continue;
    const k=(SELS&&SELS===st.id)?2:REQ.has(st.id)?1:0;
    pass[k].push(st);
  }
  const wN=z>=17?4:3;
  for(let k=0;k<3;k++){
    for(const st of pass[k]){
      for(const line of st.lls){
        for(const c of line)c._q=map.latLngToContainerPoint(c);
        if(k===0){strokeLine(line,wN+2,'rgba(255,255,255,.7)');strokeLine(line,wN,'rgba(40,110,220,.55)')}
        else if(k===1){strokeLine(line,wN+4,'rgba(255,255,255,.9)');strokeLine(line,wN+1.5,'#ff8a1f')}
        else{strokeLine(line,wN+7,'rgba(255,255,255,.95)');strokeLine(line,wN+3.5,'#3b9cff')}
      }
    }
  }
  // punti di scatto
  drawn=[];const placed=[];
  const showNum=z>=17,r=z>=18?14:12;
  if(z>=16){
    const vis=[];
    for(const p of PLIST){if(!visibleP(p))continue;const q=map.latLngToContainerPoint(p.cll);if(q.x<-pad||q.y<-pad||q.x>size.x+pad||q.y>size.y+pad)continue;vis.push({p,q})}
    vis.sort((a,b)=>(SELP&&a.p.id===SELP.id)-(SELP&&b.p.id===SELP.id));
    ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='700 '+(z>=18?13:11.5)+'px -apple-system,system-ui,sans-serif';
    for(const {p,q} of vis){
      const st=stateOf(p.id),sel=SELP&&SELP.id===p.id;let big=showNum;
      if(big&&!sel&&z<19){for(const o of placed){if(Math.abs(o.x-q.x)<24&&Math.abs(o.y-q.y)<24){big=false;break}}}
      if(big)placed.push(q);
      const rr=big?(sel?r+3:r):(z>=17?4.5:4);
      if(big&&z>=18){const a=p.h*Math.PI/180,dx=Math.sin(a),dy=-Math.cos(a),bx=q.x+dx*(rr+6),by=q.y+dy*(rr+6);
        ctx.beginPath();ctx.moveTo(bx+dx*7,by+dy*7);ctx.lineTo(bx-dy*5,by+dx*5);ctx.lineTo(bx+dy*5,by-dx*5);ctx.closePath();ctx.fillStyle='#fff';ctx.fill();ctx.strokeStyle='#0f1b2d';ctx.lineWidth=1.5;ctx.stroke()}
      ctx.beginPath();ctx.arc(q.x,q.y,rr,0,6.2832);ctx.fillStyle=COLORS[st];ctx.fill();ctx.lineWidth=sel?3:2;ctx.strokeStyle=sel?'#3b9cff':'#fff';ctx.stroke();
      if(big){ctx.fillStyle=st==='photo'?'#2a1f00':'#fff';ctx.fillText(String(p.n),q.x,q.y+.5)}
      drawn.push({e:p,p:q});
    }
  }
  // punti liberi (sempre visibili)
  for(const f of FREE.values()){
    if(todoOnly&&stateOf(f.id)==='done')continue;
    const q=map.latLngToContainerPoint(f.cll);if(q.x<-pad||q.y<-pad||q.x>size.x+pad||q.y>size.y+pad)continue;
    const sel=SELP&&SELP.id===f.id;const st=stateOf(f.id);
    ctx.beginPath();ctx.arc(q.x,q.y,sel?17:15,0,6.2832);ctx.fillStyle=st==='done'?COLORS.done:'#7b3fe4';ctx.fill();ctx.lineWidth=sel?3.5:2.5;ctx.strokeStyle=sel?'#3b9cff':'#fff';ctx.stroke();
    ctx.beginPath();for(let i=0;i<10;i++){const a=-Math.PI/2+i*Math.PI/5,rad=i%2?4.2:9;ctx.lineTo(q.x+Math.cos(a)*rad,q.y+Math.sin(a)*rad)}ctx.closePath();ctx.fillStyle='#fff';ctx.fill();
    drawn.push({e:f,p:q});
  }
}
function distSeg(p,a,b){const dx=b.x-a.x,dy=b.y-a.y,l=dx*dx+dy*dy;let t=l?((p.x-a.x)*dx+(p.y-a.y)*dy)/l:0;t=Math.max(0,Math.min(1,t));return Math.hypot(p.x-(a.x+t*dx),p.y-(a.y+t*dy))}
function streetAt(cp,tol=18){
  let best=null,bd=tol;const b=map.getBounds().pad(0.1);
  for(const st of STREETS){
    if(!b.intersects(st.bb))continue;
    for(const line of st.lls){
      let prev=map.latLngToContainerPoint(line[0]);
      for(let i=1;i<line.length;i++){const q=map.latLngToContainerPoint(line[i]);const d=distSeg(cp,prev,q);if(d<bd){bd=d;best=st}prev=q}
    }
  }
  return best;
}
function onMapClick(e){
  if(addMode){setAddPos(e.latlng);return}
  const cp=e.containerPoint;
  let best=null,bd=28;
  for(const d of drawn){const dd=Math.hypot(d.p.x-cp.x,d.p.y-cp.y);if(dd<bd){bd=dd;best=d.e}}
  if(best){openPoint(best.id);return}
  const st=streetAt(cp);
  if(st){openStreet(st.id);return}
  closePoint();closeStreet();
}

/* ---------- strade ---------- */
function syncShh(){
  const el=!$('sheet').hidden?$('sheet'):!$('ssheet').hidden?$('ssheet'):!$('asheet').hidden?$('asheet'):null;
  document.documentElement.style.setProperty('--shh',el?el.offsetHeight+'px':'0px');
}
function openStreet(sid,fit){
  const st=SMAP.get(sid);if(!st)return;
  closePoint(true);SELS=sid;$('ssheet').hidden=false;renderStreetSheet();syncShh();redraw();
  if(fit)map.fitBounds(st.bb,{paddingTopLeft:[20,110],paddingBottomRight:[20,$('ssheet').offsetHeight+20],maxZoom:19,animate:false});
}
function closeStreet(){SELS=null;$('ssheet').hidden=true;syncShh();redraw()}
function renderStreetSheet(){
  const st=SMAP.get(SELS);if(!st)return;
  const req=REQ.has(st.id),tok=!!getToken();
  $('sName').textContent=st.name;
  const n=gen(st).length;
  $('sSub').textContent=`${st.len} m · circa ${n} punti di scatto (uno ogni ${STEP} m)`;
  const pr=streetProgress(st.id);
  $('sProg').textContent=req?`In richiesta${REQ.get(st.id).pending?' (in coda)':''} · ${pr.full}/${pr.total} punti completi (avanti e indietro) · ${pr.photos} foto`:'Non ancora richiesta.';
  $('sBar').hidden=!req;$('sBar').firstElementChild.style.width=pr.total?(100*pr.full/pr.total)+'%':'0';
  const b=$('sBtn');b.hidden=!tok;b.className='btn wide '+(req?'ghost':'primary');
  b.textContent=req?'Togli dalle richieste':'＋ Aggiungi alle strade da mappare';
  $('sNoTok').hidden=tok;$('sGo').hidden=!req;
}
async function toggleStreet(){
  const st=SMAP.get(SELS);if(!st)return;const on=!REQ.has(st.id);
  if(!on){const pr=streetProgress(st.id);
    if(!confirm(pr.photos?`Togliere ${st.name}? Le ${pr.photos} foto già caricate restano salvate.`:`Togliere ${st.name} dalle richieste?`))return}
  await enqueue({type:'strada',streetId:st.id,name:st.name,on,requestedAt:nowIso()});
  renderStreetSheet();
  if(on)toast(`${st.name}: ${gen(st).length} punti creati`,2200);
  processQueue();
}
function renderLists(){
  const ls=$('listS');ls.innerHTML='';
  if(!REQ.size){ls.innerHTML='<p class="hint">Nessuna strada richiesta. Tocca una linea blu sulla mappa per sceglierla.</p>'}
  const arr=[...REQ.values()].sort((a,b)=>a.name.localeCompare(b.name,'it'));
  for(const r of arr){
    const pr=streetProgress(r.id);const li=document.createElement('div');li.className='li';
    li.innerHTML=`<div class="t"><b></b><span></span><div class="bar"><i></i></div></div><button class="btn ghost go">Vai</button><button class="btn ghost rm">✕</button>`;
    li.querySelector('b').textContent=r.name;li.querySelector('span').textContent=`${pr.full}/${pr.total} punti completi · ${pr.photos} foto`;
    li.querySelector('i').style.width=pr.total?(100*pr.full/pr.total)+'%':'0';
    li.querySelector('.go').onclick=()=>{$('lists').hidden=true;openStreet(r.id,true)};
    li.querySelector('.rm').onclick=async()=>{
      const st=SMAP.get(r.id);if(!confirm(pr.photos?`Togliere ${r.name}? Le ${pr.photos} foto restano salvate.`:`Togliere ${r.name}?`))return;
      await enqueue({type:'strada',streetId:r.id,name:r.name,on:false});renderLists();processQueue()};
    ls.appendChild(li);
  }
  const lf=$('listF');lf.innerHTML='';
  if(!FREE.size)lf.innerHTML='<p class="hint">Nessun punto libero. Usa “＋ Punto”.</p>';
  for(const f of FREE.values()){
    const li=document.createElement('div');li.className='li';li.innerHTML=`<div class="t"><b></b><span></span></div><button class="btn ghost go">Vai</button>`;
    li.querySelector('b').textContent='★ '+(f.title||'Punto senza titolo');li.querySelector('span').textContent=(f.note||'').slice(0,60)+(stateOf(f.id)==='done'?' · con foto':'');
    li.querySelector('.go').onclick=()=>{$('lists').hidden=true;map.setView(f.cll,19,{animate:false});openPoint(f.id)};lf.appendChild(li);
  }
}

/* ---------- pannello punto ---------- */
const urlCache=new Map();
async function imgUrl(path,sha){
  const k=sha||path;if(urlCache.has(k))return urlCache.get(k);
  let blob=null;
  try{const c=await imgGet(k);if(c)blob=c.blob}catch(e){}
  if(!blob){
    const r=await gh('GET',`/repos/${R}/contents/${path}?ref=${BRANCH}`,null,{Accept:'application/vnd.github.raw+json'});
    if(!r.ok)throw new Error('Foto non disponibile ('+r.status+')');
    blob=await r.blob();try{await imgPut(k,blob)}catch(e){}
  }
  const u=URL.createObjectURL(blob);urlCache.set(k,u);return u;
}
const svUrl=(c,h)=>`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${c[1]},${c[0]}`+(h==null?'':`&heading=${h}`)+'&pitch=0&fov=90';
const ptTitle=p=>p.kind==='f'?(p.title||'Punto senza titolo'):`${p.sname} #${p.n}`;
let sheetFor=null,renderTok=0;
function openPoint(id,pan=true){
  const p=PTS.get(id)||FREE.get(id);if(!p)return;
  if(selSlotPoint!==p.id){selSlot=null;selSlotPoint=p.id}
  clearTimeout(advTimer);
  closeStreet();SELP=p;sheetFor=null;$('sheet').hidden=false;document.body.classList.add('sheet-open');renderSheet();
  if(pan){
    const size=map.getSize();if(map.getZoom()<17)map.setView(p.cll,18,{animate:false});
    const q=map.latLngToContainerPoint(p.cll);const sh=$('sheet').offsetHeight;const ty=Math.max(110,(size.y-sh)/2+30);
    map.panBy([q.x-size.x/2,q.y-ty],{animate:true,duration:.3});
  }
  redraw();
}
function closePoint(silent){SELP=null;sheetFor=null;$('sheet').hidden=true;document.body.classList.remove('sheet-open');if(!silent){syncShh();redraw()}}
function fillThumbs(el,role,eid,my){
  el.innerHTML='';let n=0;
  const roles=Array.isArray(role)?role:[role];
  for(const q of queueItems.filter(q=>q.type==='photo'&&q.eid===eid&&roles.includes(q.role))){
    n++;const d=document.createElement('div');d.className='th q';const im=document.createElement('img');im.src=q._url||(q._url=URL.createObjectURL(q.blob));d.appendChild(im);
    const t=document.createElement('span');t.className='tag';t.textContent=q.error?'errore, riprovo':'in coda';d.appendChild(t);
    d.onclick=()=>openViewer({url:im.src,cap:'In coda · non ancora caricata',queueId:q.id});el.appendChild(d);
  }
  const rm=REMOTE[eid];
  for(const p of ((rm&&rm.photos)||[]).filter(p=>roles.includes(p.role))){
    n++;const d=document.createElement('div');d.className='th';const im=document.createElement('img');im.alt='';d.appendChild(im);el.appendChild(d);
    imgUrl(p.path,p.sha).then(u=>{if(my===renderTok){im.src=u;d.onclick=()=>openViewer({url:u,cap:p.path.split('/').pop(),photo:p,eid})}}).catch(()=>{d.classList.add('empty');d.textContent='non disponibile';d.onclick=()=>{suppressSlotClick=true;selectSlot(roles[0])}});
  }
  if(!n){const d=document.createElement('div');d.className='th empty';d.textContent=getToken()?'vuoto':'—';el.appendChild(d)}
}
function renderSheet(){
  const p=SELP;if(!p)return;const my=++renderTok;const tok=!!getToken();const free=p.kind==='f';
  const typing=document.activeElement&&['TEXTAREA','INPUT'].includes(document.activeElement.tagName)&&$('sheet').contains(document.activeElement);
  $('fNum').textContent=free?'★':p.n;$('fNum').className='num'+(free?' fr':'');
  $('fStreet').textContent=ptTitle(p);
  const st=stateOf(p.id);const ro=rolesOf(p.id);
  const chip=$('fState');chip.className='chip '+st;
  $('prevF').hidden=$('nextF').hidden=free;
  $('noTok').hidden=tok;
  $('dirs').hidden=free;$('notesBlk').hidden=free;$('freeFields').hidden=!free;$('btnDel').hidden=!free||!tok;
  $('btnSVfree').hidden=!free;
  if(free){
    chip.textContent=st==='done'?'Con foto':'Senza foto';
    $('fSub').textContent=p.pending?'In coda, non ancora salvato':'Punto libero';
    $('btnSVfree').href=svUrl(p.c,null);
    $('exLabel').textContent='Foto';
    if(!typing||sheetFor!==p.id){$('fTitle').value=p.title;$('fNote').value=p.note}
    $('fTitle').disabled=$('fNote').disabled=!tok;
    fillThumbs($('thEx'),['foto','extra'],p.id,my);
    $('exUp').dataset.role=$('exCam').dataset.role='foto';
  }else{
    chip.textContent=st==='done'?'✓ Completo':st==='photo'?'Manca una foto':'Da fare';
    const photos=(REMOTE[p.id]&&REMOTE[p.id].photos.length)||0;
    $('fSub').textContent=`verso ${p.h}° · ${photos} foto`+(p.orfano?' · punto orfano':'');
    $('svAv').href=svUrl(p.c,p.h);$('svIn').href=svUrl(p.c,(p.h+180)%360);
    $('exLabel').textContent='Altre foto (lati, dettagli)';$('exUp').dataset.role=$('exCam').dataset.role='extra';
    fillThumbs($('thAv'),'avanti',p.id,my);fillThumbs($('thIn'),'indietro',p.id,my);fillThumbs($('thEx'),'extra',p.id,my);
    const nt=$('notes');nt.disabled=!tok;
    if(!typing||sheetFor!==p.id){nt.value=notesOf(p.id)}
    if(tok&&sheetFor!==p.id)loadNotes(p.id);
  }
  document.querySelectorAll('#sheet .up,#sheet .cam').forEach(b=>{b.hidden=!tok;b.parentElement.hidden=!tok});
  sheetFor=p.id;$('pasteHint').hidden=!(tok&&isDesktop());paintSlots();syncShh();
}
const NOTES={};
function notesOf(id){
  for(let i=queueItems.length-1;i>=0;i--){const q=queueItems[i];if(q.type==='meta'&&q.eid===id&&q.patch.notes!==undefined)return q.patch.notes}
  return NOTES[id]||'';
}
async function loadNotes(id){
  const r=REMOTE[id];if(!r||!r.metaSha)return;
  try{const c=CACHE.scatti[id];let m;if(c&&c.sha===r.metaSha)m=c.meta;else{m=await fetchBlobJson(r.metaSha);CACHE.scatti[id]={sha:r.metaSha,meta:m};saveCache()}
    NOTES[id]=m.notes||'';if(SELP&&SELP.id===id&&document.activeElement!==$('notes'))$('notes').value=notesOf(id)}catch(e){}
}
async function handleFiles(files,source,roleArg,targetId){
  const p=SELP;if(!p||!files.length||(targetId&&targetId!==p.id))return 0;const role=roleArg||pendingRole||(p.kind==='f'?'foto':'extra');
  if(!getToken()){openSettings('Per caricare le foto inserisci prima il codice.');return 0}
  const wasDone=stateOf(p.id)==='done';
  if(source!=='appunti')toast(`Preparo ${files.length} ${files.length===1?'foto':'foto'}…`,1800);let n=0;
  for(const file of files){
    try{const exif=await readExif(file);const c=await compress(file);
      await enqueue({type:'photo',eid:p.id,role,blob:c.blob,w:c.w,h:c.h,source,exif,originalName:file.name||null});n++}
    catch(e){toast('Non riesco a leggere questa immagine: '+(file.name||'incollata'))}
  }
  if(n){
    redraw();updateProgress();renderSheet();processQueue();
    if(source==='appunti'||source==='trascinata')toast(`${source==='appunti'?'Incollata':'Aggiunta'} in ${roleName(role,p)} ✓`,2200);
    if(p.kind==='s'&&!wasDone&&stateOf(p.id)==='done')scheduleAdvance(p.id);
  }
  return n;
}
function roleName(role,p){return role==='avanti'?'Avanti':role==='indietro'?'Indietro':(p&&p.kind==='f')?'Foto':'Altre foto'}
/* ---------- riquadro selezionato per incollare / trascinare ---------- */
let selSlot=null,selSlotPoint=null,suppressSlotClick=false;
const isDesktop=()=>{try{return window.matchMedia('(hover: hover) and (pointer: fine)').matches}catch(e){return false}};
function slotEls(){return [['dirAv','avanti'],['dirIn','indietro'],['dirEx','extra']].map(([id,r])=>[$(id),r])}
function autoTargetRole(p){
  if(p.kind==='f')return 'foto';
  const r=rolesOf(p.id);
  if(!r.has('avanti'))return 'avanti';
  if(!r.has('indietro'))return 'indietro';
  return 'extra';
}
function effectiveSlot(p){
  if(p.kind==='f')return 'foto';
  if(selSlot&&selSlotPoint===p.id)return selSlot;
  return autoTargetRole(p);
}
function paintSlots(){
  const p=SELP;const show=p&&getToken();
  for(const [el,r] of slotEls()){
    const isSel=show&&((p.kind==='s'&&effectiveSlot(p)===r)||(p.kind==='f'&&r==='extra'));
    el.classList.toggle('sel',!!isSel);
  }
}
function selectSlot(role){
  if(!SELP||!getToken())return;
  const def=autoTargetRole(SELP);
  selSlot=(selSlot===role&&selSlotPoint===SELP.id)?null:role;   // secondo clic = torna all'automatico
  if(selSlot===def&&role===def)selSlot=null;
  selSlotPoint=SELP.id;paintSlots();
}
/* ---------- avanzamento automatico ---------- */
let autoAdv=true;try{autoAdv=localStorage.getItem('alb_autoadv')!=='0'}catch(e){}
let advTimer=null;
function scheduleAdvance(id){
  if(!autoAdv)return;
  clearTimeout(advTimer);
  advTimer=setTimeout(()=>{
    if(!SELP||SELP.id!==id||SELP.kind!=='s'||stateOf(id)!=='done')return;
    const all=PLIST.filter(p=>p.street===SELP.street);const i=all.findIndex(p=>p.id===id);
    const next=all.slice(i+1)[0];
    const remaining=all.filter(p=>stateOf(p.id)!=='done').length;
    if(next){openPoint(next.id);toast(`Punto completato → ${ptTitle(next)}`,2600)}
    else toast(remaining?`Ultimo punto della strada · ${remaining===1?'manca ancora 1 punto':`mancano ancora ${remaining} punti`}`:'✓ Strada completa!',3200);
  },800);
}
/* ---------- immagini da appunti / trascinamento ---------- */
function filesFromTransfer(dt){
  const out=[];if(!dt)return out;
  if(dt.items&&dt.items.length){
    for(const it of dt.items){if(it.kind==='file'&&/^image\//.test(it.type||'')){const f=it.getAsFile();if(f)out.push(f)}}
  }
  if(!out.length&&dt.files)for(const f of dt.files)if(/^image\//.test(f.type||''))out.push(f);
  return out;
}
function textFromTransfer(dt){try{return (dt.getData('text/plain')||'').trim()}catch(e){return ''}}
const inTextField=el=>!!(el&&(el.tagName==='TEXTAREA'||(el.tagName==='INPUT'&&el.type!=='checkbox'&&el.type!=='file')||el.isContentEditable));
function panelReady(){return SELP&&!$('sheet').hidden&&$('viewer').hidden&&$('settings').hidden}
async function onPaste(e){
  if(!panelReady())return;
  const dt=e.clipboardData;const files=filesFromTransfer(dt);
  if(!files.length)return;
  if(inTextField(document.activeElement)&&textFromTransfer(dt))return;   // testo in un campo: incolla normale
  e.preventDefault();
  const p=SELP;const role=effectiveSlot(p);
  await handleFiles(files,'appunti',role,p.id);
}
function slotOfNode(node){
  for(const [el,r] of slotEls())if(el.contains(node))return r;
  return null;
}
function clearDrop(){for(const [el] of slotEls())el.classList.remove('drop');$('sheet').classList.remove('dropall')}
function onDragOver(e){
  if(!panelReady()||!getToken())return;
  if(!e.dataTransfer||![...(e.dataTransfer.types||[])].includes('Files'))return;
  e.preventDefault();e.dataTransfer.dropEffect='copy';
  const r=slotOfNode(e.target);clearDrop();
  if(r){slotEls().find(x=>x[1]===r)[0].classList.add('drop')}else if($('sheet').contains(e.target)){$('sheet').classList.add('dropall')}
}
function onDragLeave(e){if(!e.relatedTarget)clearDrop()}
async function onDrop(e){
  if(!panelReady())return;
  const files=filesFromTransfer(e.dataTransfer);clearDrop();
  if(!files.length)return;
  e.preventDefault();
  if(!getToken()){openSettings('Per caricare le foto inserisci prima il codice.');return}
  const p=SELP;const r=slotOfNode(e.target);
  const role=(p.kind==='s'&&r)?r:effectiveSlot(p);
  await handleFiles(files,'trascinata',role,p.id);
}
async function saveNotes(){
  const p=SELP;if(!p||p.kind!=='s'||!getToken())return;const v=$('notes').value.trim();
  if(v===notesOf(p.id).trim())return;
  await enqueue({type:'meta',eid:p.id,patch:{notes:v}});NOTES[p.id]=v;processQueue();
}
async function saveFree(){
  const p=SELP;if(!p||p.kind!=='f'||!getToken())return;
  const title=$('fTitle').value.trim(),note=$('fNote').value.trim();
  if(title===p.title&&note===p.note)return;
  await enqueue({type:'meta',eid:p.id,patch:{title,note}});redraw();renderSheet();processQueue();
}
async function deleteFree(){
  const p=SELP;if(!p||p.kind!=='f')return;
  if(!confirm(`Eliminare “${p.title||'questo punto'}” e le sue foto? Non si può annullare.`))return;
  if(!navigator.onLine){toast('Serve la rete per eliminare');return}
  try{
    const rm=REMOTE[p.id];
    for(const ph of ((rm&&rm.photos)||[])){const r=await ghJson('DELETE',`/repos/${R}/contents/${ph.path}`,{message:`Elimina foto ${p.id}`,sha:ph.sha,branch:BRANCH});if(!r.ok&&r.status!==404)throw httpErr(r,'Eliminazione foto')}
    const g=await ghJson('GET',`/repos/${R}/contents/${metaPath(p.id)}?ref=${BRANCH}`);
    if(g.ok){const r=await ghJson('DELETE',`/repos/${R}/contents/${metaPath(p.id)}`,{message:`Elimina punto ${p.id}`,sha:g.json.sha,branch:BRANCH});if(!r.ok)throw httpErr(r,'Eliminazione punto')}
    // elimina eventuali operazioni in coda per questo punto
    for(const q of queueItems.filter(q=>q.eid===p.id))await qDel(q.id);
    FREE_REMOTE.delete(p.id);delete CACHE.free[p.id];delete REMOTE[p.id];delete CACHE.photos[p.id];saveCache();
    await refreshQueue();closePoint();rebuild();toast('Punto eliminato')
  }catch(e){toast('Errore: '+e.message)}
}
/* viewer */
let VIEW=null;
function openViewer(o){VIEW=o;$('vImg').src=o.url;$('vCap').textContent=o.cap||'';$('vDel').hidden=!(o.photo||o.queueId);$('viewer').hidden=false}
function closeViewer(){$('viewer').hidden=true;VIEW=null;$('vImg').removeAttribute('src')}
async function deleteViewed(){
  const v=VIEW;if(!v)return;
  if(!confirm('Eliminare questa foto?'))return;
  try{
    if(v.queueId){await qDel(v.queueId);await refreshQueue()}
    else{
      const r=await ghJson('DELETE',`/repos/${R}/contents/${v.photo.path}`,{message:`Elimina foto ${v.eid}`,sha:v.photo.sha,branch:BRANCH});
      if(!r.ok&&r.status!==404)throw httpErr(r,'Eliminazione');
      const rm=REMOTE[v.eid];if(rm){rm.photos=rm.photos.filter(p=>p.path!==v.photo.path);CACHE.photos[v.eid]=rm.photos;saveCache()}
      await updateJson(metaPath(v.eid),()=>baseMeta(v.eid),m=>{m.photos=(m.photos||[]).filter(p=>p.file!==v.photo.path)},`Metadati ${v.eid}`);
    }
    closeViewer();toast('Foto eliminata');rebuild();renderSheet();
  }catch(e){toast('Errore: '+e.message)}
}

/* ---------- nuovo punto libero ---------- */
const pinIcon=()=>L.divIcon({className:'',html:'<div class="pin-free"></div>',iconSize:[0,0]});
function startAdd(){
  if(!getToken()){openSettings('Per aggiungere punti inserisci prima il codice.');return}
  closePoint(true);closeStreet();addMode=true;$('asheet').hidden=false;$('aTitle').value='';$('aNote').value='';
  if(addMarker)map.removeLayer(addMarker);
  addMarker=L.marker(map.getCenter(),{draggable:true,icon:pinIcon(),zIndexOffset:2000}).addTo(map);
  syncShh();redraw();
}
function setAddPos(ll){if(addMarker)addMarker.setLatLng(ll)}
function endAdd(){addMode=false;$('asheet').hidden=true;if(addMarker){map.removeLayer(addMarker);addMarker=null}syncShh();redraw()}
async function confirmAdd(){
  if(!addMarker)return;const ll=addMarker.getLatLng();
  const title=$('aTitle').value.trim(),note=$('aNote').value.trim();
  const id='libero-'+Date.now().toString(36)+rnd().slice(0,3);
  const base={id,kind:'libero',title:title||'Punto senza titolo',note,coordinates:{lat:+ll.lat.toFixed(6),lng:+ll.lng.toFixed(6)},photos:[],created:nowIso(),updated:nowIso()};
  endAdd();
  await enqueue({type:'libero-crea',eid:id,base});
  openPoint(id,false);toast('Punto aggiunto: ora puoi caricare le foto',2500);processQueue();
}

/* ---------- impostazioni ---------- */
function openSettings(msg){
  $('settings').hidden=false;$('tok').value='';
  $('tokMsg').textContent=msg||(getToken()?'Codice salvato su questo dispositivo ✓':'Nessun codice: la mappa è in sola lettura.');
  if(!getToken())$('guide').open=true;renderQueueList();
}
function closeSettings(){$('settings').hidden=true}
async function saveToken(){
  const v=$('tok').value.trim();
  if(!v){$('tokMsg').textContent='Incolla prima il codice.';return}
  localStorage.setItem(TOKEN_KEY,v);$('tok').value='';
  $('tokMsg').innerHTML='<span class="spin"></span>Verifico…';
  try{
    const r=await ghJson('GET',`/repos/${R}`);
    if(r.status===401){localStorage.removeItem(TOKEN_KEY);$('tokMsg').textContent='Codice non valido o scaduto.';return}
    if(r.status===404){localStorage.removeItem(TOKEN_KEY);$('tokMsg').textContent=`Il codice non vede il repository ${REPO}: nel passo “Repository access” scegli proprio quello.`;return}
    if(!r.ok)throw httpErr(r);
    if(r.json.permissions&&!r.json.permissions.push)$('tokMsg').textContent='Il codice legge ma non scrive: imposta Contents → Read and write.';
    else $('tokMsg').textContent=`Collegato a ${r.json.full_name} ✓ (lettura e scrittura)`;
    afterTokenChange();syncRemote(true);processQueue();
  }catch(e){$('tokMsg').textContent=e.offline?'Sei offline: il codice è salvato, verificherò dopo.':('Errore: '+e.message)}
}
function afterTokenChange(){if(SELP)renderSheet();if(SELS)renderStreetSheet()}
function removeToken(){
  if(!getToken())return;
  if(!confirm('Rimuovere il codice da questo telefono?'))return;
  localStorage.removeItem(TOKEN_KEY);$('tokMsg').textContent='Codice rimosso.';afterTokenChange();
}
function renderQueueList(){
  const el=$('queueList');if(!el)return;
  if(!queueItems.length){el.textContent='Coda vuota.';return}
  el.innerHTML='';
  const names={photo:'foto',meta:'modifica','strada':'strada','libero-crea':'nuovo punto'};
  for(const q of queueItems){const d=document.createElement('div');const e=PTS.get(q.eid)||FREE.get(q.eid);d.textContent=`${names[q.type]||q.type} · ${q.type==='strada'?q.name:(e?ptTitle(e):q.eid)}${q.error?' · '+q.error:''}`;el.appendChild(d)}
}

/* ---------- geolocalizzazione, layer ---------- */
function locate(){
  if(!navigator.geolocation){toast('Posizione non disponibile');return}
  toast('Cerco la tua posizione…',1500);
  navigator.geolocation.getCurrentPosition(pos=>{
    const ll=L.latLng(pos.coords.latitude,pos.coords.longitude);
    if(meDot)map.removeLayer(meDot);
    meDot=L.layerGroup([L.circle(ll,{radius:pos.coords.accuracy,color:'#3b9cff',weight:1,fillOpacity:.1,interactive:false}),L.circleMarker(ll,{radius:8,color:'#fff',weight:3,fillColor:'#3b9cff',fillOpacity:1,interactive:false})]).addTo(map);
    map.setView(ll,Math.max(map.getZoom(),18));
  },err=>toast(err.code===1?'Permesso posizione negato (Impostazioni → Safari)':'Posizione non trovata'),{enableHighAccuracy:true,timeout:10000,maximumAge:15000});
}
function toggleLayer(){
  satOn=!satOn;
  if(satOn){map.removeLayer(baseOSM);baseSat.addTo(map);$('btnLayer').classList.add('on')}
  else{map.removeLayer(baseSat);baseOSM.addTo(map);$('btnLayer').classList.remove('on')}
  try{localStorage.setItem('alb_sat',satOn?'1':'0')}catch(e){}
}

/* ---------- avvio ---------- */
const VER=(document.currentScript&&document.currentScript.src.split('v=')[1])||'dev';
function navPt(d){
  if(!SELP||SELP.kind!=='s')return;
  const list=PLIST.filter(p=>p.street===SELP.street&&visibleP(p));const i=list.findIndex(p=>p.id===SELP.id);
  if(!list.length)return;const nx=list[(i+d+list.length)%list.length];openPoint(nx.id);
}
async function loadStreets(){
  const d=await (await fetch('data/strade.json?v='+VER)).json();
  for(const s of d.streets){
    let mn=[90,180],mx=[-90,-180];
    s.lls=s.lines.map(l=>l.map(c=>{if(c[1]<mn[0])mn[0]=c[1];if(c[1]>mx[0])mx[0]=c[1];if(c[0]<mn[1])mn[1]=c[0];if(c[0]>mx[1])mx[1]=c[0];return L.latLng(c[1],c[0])}));
    s.bb=L.latLngBounds(mn,mx);STREETS.push(s);SMAP.set(s.id,s);
  }
}
async function init(){
  initMap();$('ver').textContent=VER;
  $('prefill').href=`https://github.com/settings/personal-access-tokens/new?name=Facciate+Albisola&description=Foto+strade+di+Albisola&target_name=${OWNER}&expires_in=90&contents=write`;
  $('btnTodo').onclick=()=>{todoOnly=!todoOnly;$('btnTodo').setAttribute('aria-pressed',todoOnly);redraw();toast(todoOnly?'Mostro solo i punti da fare':'Mostro tutti i punti',1500)};
  $('btnSettings').onclick=()=>openSettings();$('goSettings').onclick=()=>openSettings();$('goSettings2').onclick=()=>openSettings();
  $('closeS').onclick=closeSettings;$('closeF').onclick=()=>closePoint();$('closeS2').onclick=closeStreet;
  $('prevF').onclick=()=>navPt(-1);$('nextF').onclick=()=>navPt(1);
  $('btnLayer').onclick=toggleLayer;$('btnLocate').onclick=locate;
  $('saveTok').onclick=saveToken;$('delTok').onclick=removeToken;
  $('btnSync').onclick=()=>{syncRemote(true)};$('btnQueue').onclick=()=>processQueue(true);
  $('btnStrade').onclick=()=>{renderLists();$('lists').hidden=false};$('closeL').onclick=()=>{$('lists').hidden=true};
  $('btnAdd').onclick=startAdd;$('aCancel').onclick=endAdd;$('aCancel2').onclick=endAdd;$('aOk').onclick=confirmAdd;
  $('sBtn').onclick=toggleStreet;$('sGo').onclick=()=>{const f=PLIST.find(p=>p.street===SELS);if(f){map.setView(f.cll,18,{animate:false});openPoint(f.id)}};
  document.querySelectorAll('#sheet .up').forEach(b=>b.onclick=()=>{pendingRole=b.dataset.role;$('inpGal').click()});
  document.querySelectorAll('#sheet .cam').forEach(b=>b.onclick=()=>{pendingRole=b.dataset.role;$('inpCam').click()});
  $('inpGal').onchange=e=>{const fs=[...e.target.files];e.target.value='';handleFiles(fs,'galleria')};
  $('inpCam').onchange=e=>{const fs=[...e.target.files];e.target.value='';handleFiles(fs,'fotocamera')};
  $('notes').addEventListener('blur',saveNotes);$('fTitle').addEventListener('blur',saveFree);$('fNote').addEventListener('blur',saveFree);
  $('btnDel').onclick=deleteFree;
  for(const [el,r] of slotEls())el.addEventListener('click',ev=>{if(suppressSlotClick){suppressSlotClick=false;return}if(ev.target.closest('button,a,input,textarea'))return;if(ev.target.closest('.th')&&!ev.target.closest('.th.empty')&&!ev.target.closest('.th.q'))return;selectSlot(r)});
  document.addEventListener('paste',onPaste);
  document.addEventListener('dragover',onDragOver);document.addEventListener('dragleave',onDragLeave);document.addEventListener('drop',onDrop);
  $('autoAdv').checked=autoAdv;$('autoAdv').onchange=e=>{autoAdv=e.target.checked;try{localStorage.setItem('alb_autoadv',autoAdv?'1':'0')}catch(x){}};
  $('vClose').onclick=closeViewer;$('vDel').onclick=deleteViewed;
  window.addEventListener('online',()=>{updateBanner();processQueue();syncRemote()});
  window.addEventListener('offline',updateBanner);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&getToken()){processQueue();syncRemote()}});
  if('ResizeObserver' in window){const ro=new ResizeObserver(syncShh);['sheet','ssheet','asheet'].forEach(i=>ro.observe($(i)))}
  await loadStreets();loadFromCache();
  if(localStorage.getItem('alb_sat')==='1')toggleLayer();
  await refreshQueue();rebuild();
  window.__app={get selSlot(){return SELP?effectiveSlot(SELP):null},STREETS,SMAP,PTS,FREE,get PLIST(){return PLIST},get REQ(){return REQ},openPoint,openStreet,toggleStreet,get SELP(){return SELP},map,stateOf,processQueue,syncRemote,refreshQueue,get REMOTE(){return REMOTE},parseExif,updateJson,gen,streetProgress,startAdd,setAddPos,streetAt,get SELS(){return SELS},get LEGACY(){return LEGACY},PF,REQ_REMOTE};
  document.body.dataset.ready='1';
  if(getToken()){await syncRemote();processQueue()}
  if('serviceWorker' in navigator&&(location.protocol==='https:'||location.hostname==='localhost')){navigator.serviceWorker.register('sw.js?v='+VER).catch(()=>{})}
}
init().catch(e=>{console.error(e);toast('Errore di avvio: '+e.message,6000)});
})();
