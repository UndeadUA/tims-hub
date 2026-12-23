// LEGO tab, Repost: when the next Vinted repost is due, how many, and which listings. The server decides that
// (server/repost.py), because it also sends the notifications. The listings come from the Chrome extension.
window.HubRepost=(()=>{
let api,top,side,info=null,err="",busy=false,all=false,mine=null,pushMsg="";
const pad=n=>String(n).padStart(2,"0");
const clock=d=>pad(d.getHours())+":"+pad(d.getMinutes());
const midnight=d=>new Date(d.getFullYear(),d.getMonth(),d.getDate(),12);
const daysTo=d=>Math.round((midnight(d)-midnight(new Date()))/864e5);
const dayName=d=>{const k=daysTo(d);return k===0?"Today":k===1?"Tomorrow":d.toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"long"})};
const many=(n,w)=>`${n} ${w}${n===1?"":"s"}`;
const age=i=>Math.floor((Date.now()/1000-i.uploaded)/86400);
const find=id=>info.items.find(i=>i.id===id);
function wait(ms){const m=Math.ceil(ms/6e4),h=Math.floor(m/60),d=Math.floor(h/24);return d?`${many(d,"day")} ${h%24} h`:h?`${h} h ${m%60} min`:`${m} min`}

/* ---- this device's notifications ---- */
const canPush=()=>"serviceWorker" in navigator&&"PushManager" in window&&"Notification" in window;
const isApple=()=>/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
async function readMine(){try{const r=canPush()&&await navigator.serviceWorker.getRegistration(),s=r&&await r.pushManager.getSubscription();
  mine=s&&Notification.permission==="granted"?s:null}catch(e){mine=null}}
const bytes=t=>Uint8Array.from(atob(t.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
async function turnOn(){
  // iPhones only ask when this comes straight from the tap, so nothing may be waited for before it.
  const ok=await Notification.requestPermission();
  if(ok!=="granted")throw new Error("Notifications are blocked for this site. Allow them in the settings of your phone or browser, then try again.");
  const reg=await navigator.serviceWorker.ready,{key}=await HubSync.call("push/key",{method:"POST",body:{}}),old=await reg.pushManager.getSubscription();
  if(old)await old.unsubscribe();
  const s=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes(key)});
  await HubSync.call("push",{method:"POST",body:{endpoint:s.endpoint}});
  await HubSync.call("push/test",{method:"POST",body:{}});return "On. A test notification is on its way."}
async function turnOff(){const s=mine;await HubSync.call("push",{method:"DELETE",body:{endpoint:s.endpoint}});await s.unsubscribe();return "Notifications are off on this device."}

/* ---- page ---- */
function row(i,extra,btn){const {esc,eur}=api;
  return `<li><span><b>${esc(i.title)}</b><br><small class="muted">${eur(i.cents/100)} · ${many(age(i),"day")} · ${many(i.likes,"like")} · ${many(i.views,"view")}${extra||""}</small></span><a href="https://www.vinted.de/items/${encodeURIComponent(i.id)}" target="_blank" rel="noopener">Open</a>${btn||""}</li>`}
const NEW=`<ol class="muted" style="padding-left:20px"><li>On your PC, update the Vinted Repost Assistant to 0.9.0 (Tools tab).</li><li>Open your Vinted profile in the Chrome where you're logged in to this website.</li><li>Scroll down to the last listing.</li></ol>`;
function timer(){const p=info.plan,q=p.queue.length;
  if(!p.next)return `<h3>Next repost</h3><p class="muted">No listing is waiting to turn 30 days old.</p>`;
  const d=new Date(p.next*1000),now=Date.now();
  if(!q)return `<h3>Next repost</h3><div class="big gtime">${dayName(d)}<span> at ${clock(d)}</span></div><p style="margin:6px 0 0">Nothing to repost until then. That's when the next listing has been up for 30 days.</p>`;
  const n=p.left&&daysTo(d)===0?p.left:p.count;
  return `<h3>Next repost</h3><div class="big gtime">${p.due?"Now":dayName(d)}${p.due?"":`<span> at ${clock(d)}</span>`}</div>
    <p style="margin:6px 0 0"><b>Repost ${many(n,"listing")}</b>${p.due?".":`, in ${wait(d-now)}.`}${p.done?` ${many(p.done,"upload")} already today.`:""}</p>
    <p class="muted" style="margin:6px 0 0">${many(q,"listing")} waiting, so ${many(p.goes,"go").replace("gos","goes")} at your pace.</p>`}
function draw(){
  if(!api)return;const {esc}=api;
  if(!HubSync.on){top.innerHTML=`<p class="muted">This works on your own server, when you're logged in.</p>`;side.innerHTML="";return}
  if(!info){top.innerHTML=`<p class="muted">${esc(err||"Loading…")}</p>`;return}
  const p=info.plan,q=p.queue.map(find),pr=p.price.map(find),lim=all?q.length:Math.max(p.count,5),link=api.link();
  const old=info.at?Math.floor((Date.now()/1000-info.at)/86400):0;
  top.innerHTML=!info.at?`<h3>Your Vinted listings aren't here yet</h3>${NEW}`:timer()+
    (err?`<p class="warn">${esc(err)}</p>`:"")+
    `<p class="${old>=7?"warn":"muted"}" style="margin:6px 0 0">Listings from ${esc(new Date(info.at*1000).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}))}.${info.all?"":" Not all pages yet: scroll to the end of your profile in Chrome."}${old>=7?" Open your Vinted profile in Chrome on your PC to refresh them.":""}</p>
    ${link?`<p style="margin:10px 0 0"><a href="${esc(link)}" target="_blank" rel="noopener">Open my Vinted profile</a></p>`:""}
    ${q.length?`<h3 style="margin-top:18px">Repost these first</h3><p class="muted">30+ days up and fewer than 3 likes, oldest first.</p><ul class="list">${q.slice(0,lim).map(i=>row(i,"",`<button class="s" data-rdone="${i.id}">Reposted</button>`)).join("")}</ul>${q.length>lim?`<button class="s" data-rall="1" style="margin-top:8px">Show all ${q.length}</button>`:""}`:""}
    ${info.marked.length?`<h3 style="margin-top:18px">Marked as reposted</h3><ul class="list">${info.marked.map(m=>`<li><span>${esc(m.title)}</span><button class="s" data-rundo="${m.id}">Undo</button></li>`).join("")}</ul>`:""}
    ${pr.length?`<h3 style="margin-top:18px">Lower the price instead</h3><p class="muted">These have 3+ likes, which a repost would wipe, or were already reposted once.</p><ul class="list">${pr.map(i=>row(i,i.reposts?" · reposted before":"")).join("")}</ul>`:""}`;
  drawPush();
  const f=side.querySelector("#rpSet");if(!f.contains(document.activeElement)){f.elements.count.value=info.settings.count;f.elements.every.value=info.settings.every;f.elements.time.value=info.settings.time}}
function drawPush(){const {esc}=api,home=isApple()&&!(navigator.standalone||matchMedia("(display-mode: standalone)").matches);
  side.querySelector("[data-push]").innerHTML=(home?`<p class="muted">On iPhone and iPad this only works from the Home Screen: in Safari tap Share, then "Add to Home Screen". Open the hub from there, log in, and come back to this page.</p>`:
    !canPush()?`<p class="muted">This browser can't show notifications.</p>`:
    `<div class="row">${mine?`<button data-poff="1">Turn off here</button><button data-ptest="1">Send a test</button>`:`<button class="p" data-pon="1">Turn on for this device</button>`}</div>`)+
    (info&&info.devices?`<p class="muted" style="margin:8px 0 0">On for ${many(info.devices,"device")}.</p>`:"")+
    (pushMsg||info&&info.push_error?`<p class="${pushMsg?"muted":"warn"}" role="status" style="margin:8px 0 0">${esc(pushMsg||info.push_error)}</p>`:"")}

async function load(){if(!HubSync.on)return;
  try{info=await HubSync.call("repost");err=""}catch(e){err=e instanceof TypeError?"You're offline.":e.message}
  await readMine();draw();api.changed()}
async function act(f){if(busy)return;busy=true;let m="";try{m=await f()||""}catch(e){m=e.message}busy=false;return m}
async function click(e){const b=e.target.closest("button");if(!b||!info)return;const g=b.dataset;
  if(g.rall){all=true;return draw()}
  if(g.rdone||g.rundo){const m=await act(()=>HubSync.call("repost/done",{method:"POST",body:{id:g.rdone||g.rundo,done:!!g.rdone}}).then(()=>""));if(m)api.toast(m);return load()}
  const f=g.pon?turnOn:g.poff?turnOff:g.ptest?()=>HubSync.call("push/test",{method:"POST",body:{}}).then(()=>"Sent. It should appear within a minute."):null;
  if(f){b.disabled=true;pushMsg=await act(f)||"";await load()}}
async function submit(e){e.preventDefault();const x=e.target.elements;
  const m=await act(()=>HubSync.call("repost/settings",{method:"PUT",body:{count:+x.count.value,every:+x.every.value,time:x.time.value}}).then(()=>"Saved."));
  document.activeElement&&document.activeElement.blur();api.toast(m);load()}

function mount(el,a){api=a;
  el.innerHTML=`<div class="grid"><div class="card" data-top></div><div class="card" data-side ${HubSync.on?"":"hidden"}>
    <h3>Pace</h3><form id="rpSet"><div class="f"><label>How many per go<select name="count">${[1,2,3,4,5].map(n=>`<option>${n}</option>`).join("")}</select></label>
      <label>How often<select name="every">${[[1,"Every day"],[2,"Every 2 days"],[3,"Every 3 days"],[7,"Once a week"]].map(([n,t])=>`<option value="${n}">${t}</option>`).join("")}</select></label>
      <label>Time<input name="time" type="time" required></label></div><div class="row" style="margin-top:10px"><button class="p">Save</button></div></form>
    <p class="muted" style="margin-top:10px">Vinted's terms forbid deleting and re-listing the same item several times, or many items in bulk, and don't name a number. 2 a day is a careful guess, not a guarantee. That's also why each item is only suggested for one repost.</p>
    <h3 style="margin-top:18px">Notifications</h3><p class="muted">You get one only if a repost is due and you haven't done it yet. If you ignore it, the next one waits 3 days.</p><div data-push></div></div></div>`;
  top=el.querySelector("[data-top]");side=el.querySelector("[data-side]");
  el.addEventListener("click",click);el.addEventListener("submit",submit);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)load()});
  // Keeps the countdown right, and asks again once it has run out.
  setInterval(()=>{if(document.hidden||!info||location.hash!=="#lego")return;if(info.plan.next&&!info.plan.due&&info.plan.next*1000<=Date.now())load();else draw()},3e4);
  draw();load()}
const on=()=>!!(info&&info.at);
const homeLine=()=>{if(!on())return "";const p=info.plan,n=p.left||p.count;
  return p.due?`Repost ${many(n,"listing")} on Vinted today.`:p.price.length&&!p.queue.length?`${many(p.price.length,"old Vinted listing")} could use a lower price.`:""};
return{mount,homeLine,on}})();
