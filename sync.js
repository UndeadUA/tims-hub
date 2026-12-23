// Keeps the private hub the same on all of the owner's devices. The page still works on its local copy,
// and this sends what changed and fetches what other devices changed. Does nothing without the server.
window.HubSync=(()=>{
const SRV=window.HUB_SERVER;if(SRV&&!SRV.me)location.href="/login";
const on=!!(SRV&&SRV.me&&SRV.me.owner),KEY="hub-data-v1",MEM="hub-sync-v1";
let H=null,M=null,timer=0,running=null,again=false,note="";
const empty=v=>v==null||v==="";
// What is there wins, gaps are filled. Used when a device or a backup file meets items that already exist.
const fill=(have,extra)=>{const o=Object.assign({},have);Object.keys(extra).forEach(k=>{if(empty(o[k])&&!empty(extra[k]))o[k]=extra[k]});return o};
const isObj=x=>!!x&&typeof x==="object"&&!Array.isArray(x);
function merge(D,inc){let n=0,f=0;Object.keys(inc).forEach(c=>{if(!isObj(inc[c]))return;D[c]=D[c]||{};Object.keys(inc[c]).forEach(id=>{const b=inc[c][id],a=D[c][id];if(!isObj(b))return;
  if(!isObj(a)){D[c][id]=b;n++}else{const m=fill(a,b);if(JSON.stringify(m)!==JSON.stringify(a)){D[c][id]=m;f++}}})});return{added:n,filled:f}}
async function call(path,opt={}){const r=await fetch("api/"+path,{method:opt.method||"GET",headers:opt.body?{"content-type":"application/json"}:{},body:opt.body?JSON.stringify(opt.body):undefined,cache:"no-store"});
  const j=await r.json().catch(()=>({}));if(r.status===401){location.href="/login";throw new Error("Log in again.")}
  if(!r.ok){const e=new Error(j.error||"Error "+r.status);e.status=r.status;throw e}return j}

// Only remember the server's version of an item once the page's own copy is safely stored on this device too.
// Otherwise a full or cleared storage would later look like the person had deleted things.
const stored=()=>{try{return localStorage.getItem(KEY)===JSON.stringify(H.data())}catch(e){return false}};
const save=()=>{if(stored())try{localStorage.setItem(MEM,JSON.stringify(M))}catch(e){try{localStorage.removeItem(MEM)}catch(x){}}};
function diff(){const D=H.data(),out=[];
  Object.keys(D).forEach(c=>Object.keys(D[c]||{}).forEach(id=>{if(isObj(D[c][id])&&M.base[c+"/"+id]!==JSON.stringify(D[c][id]))out.push([c,id,D[c][id]])}));
  Object.keys(M.base).forEach(k=>{const i=k.indexOf("/"),c=k.slice(0,i),id=k.slice(i+1);if(!(D[c]&&D[c][id]))out.push([c,id,null])});return out}
async function pull(){const r=await call(`data?since=${M.rev}&epoch=${encodeURIComponent(M.epoch)}`),D=H.data();
  if(r.epoch!==M.epoch)M={epoch:r.epoch,rev:0,base:{}};
  const touched=new Set();
  r.docs.forEach(([c,id,v])=>{const k=c+"/"+id,mine=D[c]&&D[c][id],base=M.base[k],same=mine?base===JSON.stringify(mine):base===undefined;
    if(v){const now=same?v:base===undefined&&isObj(mine)?fill(v,mine):null;if(now){(D[c]=D[c]||{})[id]=now;touched.add(c)}M.base[k]=JSON.stringify(v)}
    else{if(same&&mine){delete D[c][id];touched.add(c)}delete M.base[k]}});
  M.rev=r.rev;if(touched.size)H.apply([...touched]);save()}
async function push(){const all=diff();
  for(let i=0;i<all.length;i+=500){const part=JSON.parse(JSON.stringify(all.slice(i,i+500)));await call("data",{method:"POST",body:{epoch:M.epoch,changes:part}});
    part.forEach(([c,id,v])=>{if(v)M.base[c+"/"+id]=JSON.stringify(v);else delete M.base[c+"/"+id]});save()}}
function say(t){if(t!==note){note=t;H.status(t)}}
function run(){if(!on||!H)return Promise.resolve(false);if(running){again=true;return running}
  running=(async()=>{try{do{again=false;await pull();await push()}while(again);say("Saved");return true}
    catch(e){say(e instanceof TypeError?"Offline":"Not synced: "+e.message);return false}finally{running=null}})();return running}
function start(h){H=h;if(!on)return;
  try{M=localStorage.getItem(KEY)?JSON.parse(localStorage.getItem(MEM)):null}catch(e){M=null}
  if(!M||!M.base)M={epoch:"",rev:0,base:{}};
  run();setInterval(()=>{if(!document.hidden)run()},3e4);
  document.addEventListener("visibilitychange",run);window.addEventListener("online",run)}
function changed(){if(!on||!H)return;say("Saving…");clearTimeout(timer);timer=setTimeout(run,300)}
// Logging out also takes the private copy off this device, but never before the server has all of it.
async function logout(){if(on){if(!await run()||diff().length)throw new Error("Not everything is saved on the server yet. Check your connection and try again.");
    H=null;["data-v1","sync-v1"].forEach(k=>localStorage.removeItem("hub-"+k));Object.keys(localStorage).filter(k=>k.startsWith("hub-snap-")||k==="hub-apikey").forEach(k=>localStorage.removeItem(k))}
  if(window.caches)await caches.keys().then(k=>Promise.all(k.map(x=>caches.delete(x)))).catch(()=>{});
  location.href="/logout"}
const out=document.getElementById("outBtn");
if(out&&SRV&&SRV.me){out.hidden=false;out.addEventListener("click",()=>{out.disabled=true;out.textContent="Logging out…";
  logout().catch(e=>{out.disabled=false;out.textContent="Log out";const n=document.getElementById("notice");if(n){document.getElementById("noticeText").textContent="You're still logged in. "+e.message;n.hidden=false;n.scrollIntoView({block:"nearest"})}})})}
return{on,start,changed,run,merge,call,logout}})();
