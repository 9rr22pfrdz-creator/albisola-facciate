/* Facciate di Albisola — app a pagina singola. Nessun codice segreto qui: il token resta in localStorage. */
(function(){
'use strict';
const OWNER='9rr22pfrdz-creator', REPO='albisola-facciate-foto', BRANCH='main';
const R=OWNER+'/'+REPO;
const TOKEN_KEY='alb_gh_token', STATUS_KEY='alb_status_v1', META_KEY='alb_meta_v1';
const MAXPX=1600, QUALITY=0.8;
const COLORS={done:'#2fbf5b',photo:'#f0b429',todo:'#ef5b45'};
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
async function refreshQueue(){try{queueItems=(await qAll()).sort((a,b)=>a.id-b.id)}catch(e){queueItems=[]}updateBanner();renderQueueList()}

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

function baseMeta(id){
  const f=FAC.get(id);
  return {facadeId:id,zone:f?f.zone:null,n:f?f.n:null,buildingIds:f?f.osm:[],street:f?f.street:null,civico:f?f.num:null,coordinates:f?{lat:f.c[1],lng:f.c[0]}:null,notes:'',done:false,photos:[],created:nowIso(),updated:nowIso()};
}
async function updateMeta(id,mutator){
  const path=`/repos/${R}/contents/data/facciate/${id}.json`;
  let last;
  for(let a=0;a<6;a++){
    const g=await ghJson('GET',`${path}?ref=${BRANCH}`);
    let meta,sha=null;
    if(g.status===200){sha=g.json.sha;try{meta=JSON.parse(b64utf8(g.json.content))}catch(e){meta=baseMeta(id)}}
    else if(g.status===404)meta=baseMeta(id);
    else throw httpErr(g,'Lettura metadati');
    meta.photos=meta.photos||[];
    mutator(meta);meta.updated=nowIso();
    const body={message:`Metadati ${id}`,content:utf8b64(JSON.stringify(meta,null,1)),branch:BRANCH};if(sha)body.sha=sha;
    const p=await ghJson('PUT',path,body);
    if(p.ok){applyMeta(id,meta,p.json.content.sha);return meta}
    last=p;
    if(p.status===409||p.status===422){await sleep(300+Math.random()*500*(a+1));continue}
    throw httpErr(p,'Salvataggio metadati');
  }
  throw httpErr(last,'Conflitto metadati (troppi tentativi)');
}

/* ---------- stato facciate ---------- */
const FAC=new Map();     // id -> facciata
let FLIST=[];
let ST=lsGet(STATUS_KEY,{});   // id -> {ph:n, done:0/1}
let REMOTE={};           // id -> {photos:[{path,sha}], metaSha, meta}
const META_CACHE=lsGet(META_KEY,{}); // id -> {sha, meta}
const LOCAL={};          // id -> override ottimistici {done,notes}
function stateOf(id){
  const s=ST[id]||{};const l=LOCAL[id];
  const done=l&&l.done!==undefined?l.done:!!s.done;
  const ph=(s.ph||0)+queueItems.filter(q=>q.type==='photo'&&q.facadeId===id).length;
  return done?'done':ph?'photo':'todo';
}
function saveStatus(){lsSet(STATUS_KEY,ST)}
function applyMeta(id,meta,sha){
  META_CACHE[id]={sha,meta};lsSet(META_KEY,META_CACHE);
  const r=REMOTE[id]||(REMOTE[id]={photos:[]});r.meta=meta;r.metaSha=sha;
  ST[id]=Object.assign(ST[id]||{},{done:meta.done?1:0,ph:Math.max((r.photos||[]).length,(meta.photos||[]).length)});
  saveStatus();refreshAfterChange(id);
}
function counts(){let d=0,p=0,t=0;for(const f of FLIST){const s=stateOf(f.id);if(s==='done')d++;else if(s==='photo')p++;else t++}return {d,p,t}}
function updateProgress(){const c=counts();$('prog').textContent=`${c.d}/${FLIST.length} fatte`+(c.p?` · ${c.p} con foto`:'');$('btnTodo').textContent=`Da fare (${c.t+c.p})`}

async function syncRemote(manual){
  if(!getToken()){return}
  if(!navigator.onLine){if(manual)toast('Sei offline');return}
  $('syncInfo').textContent='Sincronizzo…';
  try{
    const r=await ghJson('GET',`/repos/${R}/git/trees/${BRANCH}?recursive=1`);
    if(r.status===401){setSync('Codice non valido o scaduto. Creane uno nuovo.');return}
    if(r.status===404||r.status===409){setSync('Repository vuoto o non raggiungibile: controlla il codice.');return}
    if(!r.ok)throw httpErr(r,'Sincronizzazione');
    const photos={},metas={};
    for(const e of r.json.tree){
      if(e.type!=='blob')continue;
      let m=/^foto\/([^/]+)\/([^/]+\.(?:jpe?g|png|webp))$/i.exec(e.path);
      if(m){(photos[m[1]]||(photos[m[1]]=[])).push({path:e.path,sha:e.sha});continue}
      m=/^data\/facciate\/([^/]+)\.json$/.exec(e.path);
      if(m)metas[m[1]]=e.sha;
    }
    const newST={};
    REMOTE={};
    const toFetch=[];
    for(const id of new Set([...Object.keys(photos),...Object.keys(metas)])){
      const ph=(photos[id]||[]).sort((a,b)=>a.path<b.path?1:-1);
      REMOTE[id]={photos:ph,metaSha:metas[id]||null};
      const c=META_CACHE[id];
      if(metas[id]){ if(c&&c.sha===metas[id]){REMOTE[id].meta=c.meta}else toFetch.push(id) }
      newST[id]={ph:ph.length,done:(REMOTE[id].meta&&REMOTE[id].meta.done)?1:0};
    }
    ST=newST;saveStatus();redraw();updateProgress();if(SEL)renderSheet();
    // scarica solo i metadati cambiati (cache per sha)
    let i=0;
    const worker=async()=>{while(i<toFetch.length){const id=toFetch[i++];try{
      const b=await ghJson('GET',`/repos/${R}/git/blobs/${metas[id]}`);
      if(b.ok){const meta=JSON.parse(b64utf8(b.json.content));META_CACHE[id]={sha:metas[id],meta};REMOTE[id].meta=meta;ST[id]=Object.assign(ST[id]||{},{done:meta.done?1:0})}
    }catch(e){}}};
    await Promise.all([worker(),worker(),worker(),worker()]);
    lsSet(META_KEY,META_CACHE);saveStatus();redraw();updateProgress();if(SEL)renderSheet();
    setSync('Aggiornato '+new Date().toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'})+` · ${Object.keys(photos).length} facciate con foto`);
  }catch(e){setSync(e.offline?'Offline: uso gli ultimi dati salvati.':('Errore: '+e.message))}
}
function setSync(t){$('syncInfo').textContent=t}
function refreshAfterChange(id){redraw();updateProgress();if(SEL&&SEL.id===id)renderSheet()}

/* ---------- coda di caricamento ---------- */
let queueBusy=false;
const tsName=()=>new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z')+'-'+Math.random().toString(36).slice(2,6);
async function enqueue(it){it.ts=Date.now();it.tries=0;await qPut(it);await refreshQueue()}
async function processQueue(manual){
  if(queueBusy)return;
  if(!getToken()){if(manual)toast('Serve il codice di accesso');return}
  if(!navigator.onLine){updateBanner();return}
  queueBusy=true;updateBanner();let okCount=0,failed=0;
  try{
    await refreshQueue();
    for(const it of [...queueItems]){
      try{
        if(it.type==='photo')await doPhoto(it);else if(it.type==='meta')await doMeta(it);
        await qDel(it.id);okCount++;
        if(it.type==='meta'&&LOCAL[it.facadeId]){delete LOCAL[it.facadeId].pending}
      }catch(e){
        if(e.offline){break}
        if(e.noToken){break}
        failed++;it.tries=(it.tries||0)+1;it.error=e.message;await qPut(it);
        if(e.status===401||e.status===403){toast('Codice non valido, scaduto o senza permessi');break}
      }
    }
  }finally{queueBusy=false;await refreshQueue()}
  for(const k of Object.keys(LOCAL))if(!queueItems.some(q=>q.facadeId===k&&q.type==='meta'))delete LOCAL[k];
  redraw();updateProgress();if(SEL)renderSheet();
  if(okCount&&!failed)toast(okCount===1?'Salvato ✓':`${okCount} elementi salvati ✓`);
  else if(failed)toast('Qualcosa non è andato: riprovo più tardi');
}
async function doPhoto(it){
  if(!it.path){it.path=`foto/${it.facadeId}/${tsName()}.jpg`;await qPut(it)}
  if(!it.committed){
    const content=await blobToB64(it.blob);
    const r=await ghJson('PUT',`/repos/${R}/contents/${it.path}`,{message:`Foto ${it.facadeId}`,content,branch:BRANCH});
    if(r.ok){it.sha=r.json.content.sha}
    else if(r.status===422){/* il file esiste già: un tentativo precedente è andato a buon fine */}
    else throw httpErr(r,'Caricamento foto');
    it.committed=true;await qPut(it);
  }
  const rec={file:it.path,uploaded:nowIso(),source:it.source,width:it.w,height:it.h,bytes:it.blob.size,originalName:it.originalName||null,takenAt:it.exif.takenAt||null,gps:it.exif.gps||null,heading:it.exif.heading!=null?it.exif.heading:null,headingRef:it.exif.headingRef||null};
  const meta=await updateMeta(it.facadeId,m=>{
    if(!m.photos.some(p=>p.file===it.path))m.photos.push(rec);
    if(it.markDone)m.done=true;
    if(it.notes&&!m.notes)m.notes=it.notes;
  });
  // aggiorna lista foto locale
  const r2=REMOTE[it.facadeId]||(REMOTE[it.facadeId]={photos:[]});
  if(it.sha&&!r2.photos.some(p=>p.path===it.path)){r2.photos.unshift({path:it.path,sha:it.sha});await imgPut(it.sha,it.blob)}
  ST[it.facadeId]=Object.assign(ST[it.facadeId]||{},{ph:(r2.photos||[]).length,done:meta.done?1:0});saveStatus();
}
async function doMeta(it){
  await updateMeta(it.facadeId,m=>{Object.assign(m,it.patch)});
}

/* ---------- mappa ---------- */
let map,canvas,ctx,baseOSM,baseSat,satOn=false,bLayer,meDot,todoOnly=false,SEL=null,drawn=[];
function initMap(){
  map=L.map('map',{zoomControl:false,zoomAnimation:false,fadeAnimation:false,markerZoomAnimation:false,maxZoom:21,minZoom:14,tap:true,preferCanvas:true,attributionControl:true}).setView([44.3315,8.5131],17);
  baseOSM=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxNativeZoom:19,maxZoom:21,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(map);
  baseSat=L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxNativeZoom:19,maxZoom:21,attribution:'Immagini © Esri, Maxar, Earthstar Geographics'});
  canvas=document.createElement('canvas');canvas.id='facLayer';map.getContainer().appendChild(canvas);ctx=canvas.getContext('2d');
  map.on('move zoom resize moveend zoomend',schedule);
  map.on('click',onMapClick);
}
let rq=0;function schedule(){if(!rq)rq=requestAnimationFrame(()=>{rq=0;draw()})}
function redraw(){schedule()}
function visible(f){return !todoOnly||stateOf(f.id)!=='done'}
function draw(){
  if(!map||!ctx)return;
  const size=map.getSize(),dpr=window.devicePixelRatio||1;
  if(canvas.width!==Math.round(size.x*dpr)||canvas.height!==Math.round(size.y*dpr)){canvas.width=Math.round(size.x*dpr);canvas.height=Math.round(size.y*dpr);canvas.style.width=size.x+'px';canvas.style.height=size.y+'px'}
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,size.x,size.y);
  const z=map.getZoom(),pad=40;
  const showNum=z>=17,r=z>=18?14:z>=17?12:z>=16?5:3.5;
  const gridN=z>=19?0:24;
  drawn=[];const placed=[];
  const vis=[];
  for(const f of FLIST){
    if(!visible(f))continue;
    const p=map.latLngToContainerPoint(f.cll);
    if(p.x<-pad||p.y<-pad||p.x>size.x+pad||p.y>size.y+pad)continue;
    vis.push({f,p});
  }
  // linee
  if(z>=16){
    ctx.lineCap='round';ctx.lineJoin='round';
    for(const {f} of vis){
      const st=stateOf(f.id);const sel=SEL&&SEL.id===f.id;
      for(const ln of f.lls){
        ctx.beginPath();ln.forEach((ll,i)=>{const q=map.latLngToContainerPoint(ll);i?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y)});
        ctx.strokeStyle='rgba(255,255,255,.95)';ctx.lineWidth=(sel?9:z>=18?7:5.5);ctx.stroke();
        ctx.strokeStyle=sel?'#3b9cff':COLORS[st];ctx.lineWidth=sel?6:z>=18?4.5:3.5;ctx.stroke();
      }
    }
  }
  // marcatori (selezionato per ultimo)
  vis.sort((a,b)=>(SEL&&a.f.id===SEL.id)-(SEL&&b.f.id===SEL.id)||a.f.n-b.f.n);
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='700 '+(z>=18?13:11.5)+'px -apple-system,system-ui,sans-serif';
  for(const {f,p} of vis){
    const st=stateOf(f.id);const sel=SEL&&SEL.id===f.id;
    let big=showNum;
    if(big&&gridN&&!sel){for(const q of placed){if(Math.abs(q.x-p.x)<gridN&&Math.abs(q.y-p.y)<gridN){big=false;break}}}
    if(big)placed.push(p);
    const rr=big?(sel?r+3:r):(z>=17?4.5:r);
    ctx.beginPath();ctx.arc(p.x,p.y,rr,0,6.2832);
    ctx.fillStyle=COLORS[st];ctx.fill();ctx.lineWidth=sel?3:2;ctx.strokeStyle=sel?'#3b9cff':'#fff';ctx.stroke();
    if(big){ctx.fillStyle=st==='photo'?'#2a1f00':'#fff';ctx.fillText(String(f.n),p.x,p.y+.5)}
    drawn.push({f,p});
  }
  // posizione GPS gestita da Leaflet (layer) — nulla da fare
}
function onMapClick(e){
  const cp=e.containerPoint;const z=map.getZoom();
  let best=null,bd=(z>=17?28:20);
  for(const d of drawn){const dd=Math.hypot(d.p.x-cp.x,d.p.y-cp.y);if(dd<bd){bd=dd;best=d.f}}
  if(!best&&z>=16){
    let md=18;
    for(const d of drawn){for(const ln of d.f.lls){for(let i=0;i<ln.length-1;i++){const a=map.latLngToContainerPoint(ln[i]),b=map.latLngToContainerPoint(ln[i+1]);const dd=distSeg(cp,a,b);if(dd<md){md=dd;best=d.f}}}}
  }
  if(best)openFacade(best.id);else if(SEL)closeFacade();
}
function distSeg(p,a,b){const dx=b.x-a.x,dy=b.y-a.y,l=dx*dx+dy*dy;let t=l?((p.x-a.x)*dx+(p.y-a.y)*dy)/l:0;t=Math.max(0,Math.min(1,t));return Math.hypot(p.x-(a.x+t*dx),p.y-(a.y+t*dy))}

async function loadData(){
  const zs=await (await fetch('data/zones.json?v='+VER)).json();
  const b=L.featureGroup();
  for(const z of zs.zones){
    const [fj,bj]=await Promise.all([fetch(z.facades+'?v='+VER).then(r=>r.json()),fetch(z.buildings+'?v='+VER).then(r=>r.json())]);
    L.geoJSON(bj,{interactive:false,style:{color:'#6b7a90',weight:.8,fillColor:'#8796ab',fillOpacity:.22}}).addTo(b);
    for(const ft of fj.features){
      const p=ft.properties;
      const f={id:p.id,n:p.n,street:p.street,num:p.num,len:p.len,osm:p.osm,c:p.c,sv:p.sv,h:p.h,zone:z.id,cll:L.latLng(p.c[1],p.c[0]),
        lls:ft.geometry.coordinates.map(ln=>ln.map(c=>L.latLng(c[1],c[0])))};
      FAC.set(f.id,f);FLIST.push(f);
    }
  }
  bLayer=b.addTo(map);
  FLIST.sort((a,b)=>a.n-b.n);
}

/* ---------- pannello facciata ---------- */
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
function title(f){return (f.street||'Via senza nome')+(f.num?' '+f.num:'')}
function openFacade(id,pan=true){
  const f=FAC.get(id);if(!f)return;
  SEL=f;document.body.classList.add('sheet-open');$('sheet').hidden=false;renderSheet();
  if(pan){
    const size=map.getSize();if(map.getZoom()<17)map.setView(f.cll,18,{animate:false});
    const p=map.latLngToContainerPoint(f.cll);const ty=size.y*0.22;
    map.panBy([p.x-size.x/2,p.y-ty],{animate:true,duration:.3});
  }
  redraw();
}
function closeFacade(){SEL=null;$('sheet').hidden=true;document.body.classList.remove('sheet-open');redraw()}
let renderTok=0;
function renderSheet(){
  const f=SEL;if(!f)return;const my=++renderTok;
  const st=stateOf(f.id);
  $('fNum').textContent=f.n;$('fStreet').textContent=title(f);
  $('fSub').textContent=`~${Math.round(f.len)} m di facciata`+(f.osm&&f.osm.length>1?` · ${f.osm.length} edifici`:'');
  const chip=$('fState');chip.className='chip '+st;chip.textContent=st==='done'?'✓ Fatta':st==='photo'?'Con foto':'Da fare';
  $('btnSV').href=`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${f.sv[1]},${f.sv[0]}&heading=${f.h}&pitch=0&fov=90`;
  const tok=!!getToken();
  $('noTok').hidden=tok;$('upRow').hidden=!tok;
  const bd=$('btnDone');bd.hidden=!tok;bd.className='btn wide '+(st==='done'?'':'ok');bd.textContent=st==='done'?'Segna come da fare':'✓ Segna come fatta';
  const nt=$('notes');nt.disabled=!tok;
  const rm=REMOTE[f.id];const loc=LOCAL[f.id];
  if(document.activeElement!==nt){nt.value=loc&&loc.notes!==undefined?loc.notes:((rm&&rm.meta&&rm.meta.notes)||'')}
  const th=$('thumbs');th.innerHTML='';
  const qs=queueItems.filter(q=>q.type==='photo'&&q.facadeId===f.id);
  for(const q of qs){
    const d=document.createElement('div');d.className='th q';const im=document.createElement('img');im.src=q._url||(q._url=URL.createObjectURL(q.blob));d.appendChild(im);
    const t=document.createElement('span');t.className='tag';t.textContent=q.error?'errore, riprovo':'in coda';d.appendChild(t);
    d.onclick=()=>openViewer({url:im.src,cap:'In coda · non ancora caricata',queueId:q.id});th.appendChild(d);
  }
  const photos=(rm&&rm.photos)||[];
  for(const p of photos){
    const d=document.createElement('div');d.className='th';const im=document.createElement('img');im.alt='';d.appendChild(im);th.appendChild(d);
    imgUrl(p.path,p.sha).then(u=>{if(my===renderTok){im.src=u;d.onclick=()=>openViewer({url:u,cap:p.path.split('/').pop(),photo:p,facadeId:f.id})}}).catch(()=>{d.classList.add('add');d.textContent='non disponibile'});
  }
  if(!photos.length&&!qs.length){const d=document.createElement('div');d.className='th add';d.textContent=tok?'Nessuna foto ancora':'Collega il codice per vedere le foto';th.appendChild(d)}
  const info=[];if(rm&&rm.meta&&rm.meta.updated)info.push('Aggiornata '+new Date(rm.meta.updated).toLocaleString('it-IT',{dateStyle:'short',timeStyle:'short'}));
  $('fInfo').textContent=info.join(' · ');
}
async function handleFiles(files,source){
  const f=SEL;if(!f||!files.length)return;
  if(!getToken()){openSettings('Per caricare le foto inserisci prima il codice.');return}
  toast(`Preparo ${files.length} ${files.length===1?'foto':'foto'}…`,1800);
  let n=0;
  for(const file of files){
    try{
      const exif=await readExif(file);const c=await compress(file);
      await enqueue({type:'photo',facadeId:f.id,blob:c.blob,w:c.w,h:c.h,source,exif,originalName:file.name||null,markDone:true,notes:$('notes').value.trim()||''});n++;
    }catch(e){toast('Non riesco a leggere questa immagine: '+file.name)}
  }
  if(n){redraw();updateProgress();renderSheet();processQueue()}
}
async function setDone(v){
  const f=SEL;if(!f)return;
  LOCAL[f.id]=Object.assign(LOCAL[f.id]||{},{done:v});
  await enqueue({type:'meta',facadeId:f.id,patch:{done:v}});
  redraw();updateProgress();renderSheet();processQueue();
}
async function saveNotes(){
  const f=SEL;if(!f||!getToken())return;
  const v=$('notes').value.trim();const rm=REMOTE[f.id];
  const cur=(LOCAL[f.id]&&LOCAL[f.id].notes!==undefined)?LOCAL[f.id].notes:((rm&&rm.meta&&rm.meta.notes)||'');
  if(v===cur)return;
  LOCAL[f.id]=Object.assign(LOCAL[f.id]||{},{notes:v});
  await enqueue({type:'meta',facadeId:f.id,patch:{notes:v}});processQueue();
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
      const r=await ghJson('DELETE',`/repos/${R}/contents/${v.photo.path}`,{message:`Elimina foto ${v.facadeId}`,sha:v.photo.sha,branch:BRANCH});
      if(!r.ok&&r.status!==404)throw httpErr(r,'Eliminazione');
      const rm=REMOTE[v.facadeId];if(rm)rm.photos=rm.photos.filter(p=>p.path!==v.photo.path);
      await updateMeta(v.facadeId,m=>{m.photos=m.photos.filter(p=>p.file!==v.photo.path)});
      ST[v.facadeId]=Object.assign(ST[v.facadeId]||{},{ph:(rm&&rm.photos.length)||0});saveStatus();
    }
    closeViewer();toast('Foto eliminata');redraw();updateProgress();renderSheet();
  }catch(e){toast('Errore: '+e.message)}
}

/* ---------- impostazioni ---------- */
function openSettings(msg){
  $('settings').hidden=false;$('tok').value='';
  $('tokMsg').textContent=msg||(getToken()?'Codice salvato su questo dispositivo ✓':'Nessun codice: la mappa è in sola lettura.');
  if(!getToken())$('guide').open=true;
  renderQueueList();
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
    if(r.json.permissions&&!r.json.permissions.push){$('tokMsg').textContent='Il codice legge ma non scrive: imposta Contents → Read and write.';}
    else $('tokMsg').textContent=`Collegato a ${r.json.full_name} ✓ (lettura e scrittura)`;
    renderSheetIfOpen();syncRemote(true);processQueue();
  }catch(e){$('tokMsg').textContent=e.offline?'Sei offline: il codice è salvato, verificherò dopo.':('Errore: '+e.message)}
}
function renderSheetIfOpen(){if(SEL)renderSheet()}
function removeToken(){
  if(!getToken()){return}
  if(!confirm('Rimuovere il codice da questo telefono?'))return;
  localStorage.removeItem(TOKEN_KEY);REMOTE={};$('tokMsg').textContent='Codice rimosso.';renderSheetIfOpen();
}
function renderQueueList(){
  const el=$('queueList');if(!el)return;
  if(!queueItems.length){el.textContent='Coda vuota.';return}
  el.innerHTML='';
  for(const q of queueItems){const d=document.createElement('div');const f=FAC.get(q.facadeId);d.textContent=`#${f?f.n:q.facadeId} · ${q.type==='photo'?'foto':'modifica'}${q.error?' · '+q.error:''}`;el.appendChild(d)}
}

/* ---------- geolocalizzazione ---------- */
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
function nav(d){
  if(!SEL)return;const i=FLIST.indexOf(SEL);const list=FLIST;
  for(let k=1;k<=list.length;k++){const f=list[(i+d*k+list.length*k)%list.length];if(visible(f)){openFacade(f.id);return}}
}
async function init(){
  initMap();
  $('ver').textContent=VER;
  $('prefill').href=`https://github.com/settings/personal-access-tokens/new?name=Facciate+Albisola&description=Foto+facciate+di+Albisola&target_name=${OWNER}&expires_in=90&contents=write`;
  $('btnTodo').onclick=()=>{todoOnly=!todoOnly;$('btnTodo').setAttribute('aria-pressed',todoOnly);redraw();toast(todoOnly?'Mostro solo le facciate da fare':'Mostro tutte le facciate',1500)};
  $('btnSettings').onclick=()=>openSettings();$('goSettings').onclick=()=>openSettings();
  $('closeS').onclick=closeSettings;$('closeF').onclick=closeFacade;
  $('prevF').onclick=()=>nav(-1);$('nextF').onclick=()=>nav(1);
  $('btnLayer').onclick=toggleLayer;$('btnLocate').onclick=locate;
  $('saveTok').onclick=saveToken;$('delTok').onclick=removeToken;
  $('btnSync').onclick=()=>{syncRemote(true)};$('btnQueue').onclick=()=>processQueue(true);
  $('inpGal').onchange=e=>{const fs=[...e.target.files];e.target.value='';handleFiles(fs,'galleria')};
  $('inpCam').onchange=e=>{const fs=[...e.target.files];e.target.value='';handleFiles(fs,'fotocamera')};
  $('btnDone').onclick=()=>setDone(stateOf(SEL.id)!=='done');
  $('notes').addEventListener('blur',saveNotes);
  $('vClose').onclick=closeViewer;$('vDel').onclick=deleteViewed;
  window.addEventListener('online',()=>{updateBanner();processQueue();syncRemote()});
  window.addEventListener('offline',updateBanner);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&getToken()){processQueue();syncRemote()}});
  await loadData();
  if(lsGet('alb_sat','0')==='1'||localStorage.getItem('alb_sat')==='1')toggleLayer();
  await refreshQueue();
  updateProgress();redraw();
  const first=FLIST[0];
  window.__app={FAC,FLIST,openFacade,get SEL(){return SEL},map,stateOf,processQueue,syncRemote,refreshQueue,get ST(){return ST},get REMOTE(){return REMOTE},parseExif,updateMeta};
  document.body.dataset.ready='1';
  if(getToken()){await syncRemote();processQueue()}
  if('serviceWorker' in navigator&&(location.protocol==='https:'||location.hostname==='localhost')){navigator.serviceWorker.register('sw.js?v='+VER).catch(()=>{})}
}
init().catch(e=>{console.error(e);toast('Errore di avvio: '+e.message,6000)});
})();
