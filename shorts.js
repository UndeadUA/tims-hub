// Shorts timetable: who posts when, and a warning when two people land too close together.
// On Tim's server (server/app.py) it is shared by everyone who logs in. Anywhere else it works on this device only.
window.HubShorts=(()=>{
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const pad=n=>String(n).padStart(2,"0");
const day=d=>d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
const hm=d=>pad(d.getHours())+":"+pad(d.getMinutes());
// Times offered from Monday to Sunday until you change them on the page. Suggested by the Video creation project,
// mostly from a Buffer study of YouTube posting times, not from this channel's own numbers. Same list in server/app.py.
const TIMES=[["17:00","20:00"],["18:00","21:00"],["18:00","21:00"],["18:00","21:00"],["16:00","19:00"],["11:00","19:00"],["17:00","20:00"]],GAP=2;
const DAYS=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const MIN=6e4,PLAT={youtube:"YouTube",tiktok:"TikTok",instagram:"Instagram"};
const ls={get(k,d){try{const v=localStorage.getItem("hub-"+k);return v==null?d:JSON.parse(v)}catch(e){return d}},
  set(k,v){try{localStorage.setItem("hub-"+k,JSON.stringify(v))}catch(e){}},del(k){try{localStorage.removeItem("hub-"+k)}catch(e){}}};

const SRV=window.HUB_SERVER,SHARED=!!(SRV&&SRV.me);

/* ---- two stores with the same shape ---- */
const localStore={
  load:async()=>{const d=ls.get("shortsLocal",{slots:[],friend:"Friend"});
    return{me:"me",members:[{user_id:"me",name:"Me",role:"owner"},{user_id:"friend",name:d.friend||"Friend",role:"friend"}],slots:d.slots,buffer:[],times:d.times||TIMES,gap:d.gap||GAP}},
  settings:async(times,gap)=>localStore.edit(d=>{d.times=times;d.gap=gap}),
  edit(f){const d=ls.get("shortsLocal",{slots:[],friend:"Friend"});f(d);ls.set("shortsLocal",d)},
  add:async a=>localStore.edit(d=>a.forEach(s=>d.slots.push(Object.assign({id:Date.now().toString(36)+Math.random().toString(36).slice(2,8),done:false},s)))),
  set:async(id,p)=>localStore.edit(d=>d.slots.forEach(s=>{if(s.id===id)Object.assign(s,p)})),
  del:async id=>localStore.edit(d=>{d.slots=d.slots.filter(s=>s.id!==id)})};
const call=(p,o)=>HubSync.call(p,o);
const serverStore={
  load:()=>call("timetable"),
  settings:(times,gap)=>call("times",{method:"PUT",body:{times,gap}}),
  add:a=>call("slots",{method:"POST",body:a.map(s=>({starts_at:s.starts_at,title:s.title,platforms:s.platforms}))}),
  set:(id,p)=>call("slots/"+encodeURIComponent(id),{method:"PATCH",body:p}),
  del:id=>call("slots/"+encodeURIComponent(id),{method:"DELETE",body:{}})};
const store=SHARED?serverStore:localStore;

/* ---- timetable logic, no page access ---- */
// Buffer has one post per platform. Posts within 45 minutes of the first are the same video.
function groupBuffer(rows){const out=[];
  rows.slice().sort((a,b)=>new Date(a.due_at)-new Date(b.due_at)).forEach(r=>{const t=+new Date(r.due_at),g=out[out.length-1];
    if(g&&t-g.t<=45*MIN&&!g.platforms.includes(r.service)){g.platforms.push(r.service);g.done=g.done&&r.status==="sent"}
    else out.push({id:"b-"+r.id,t,title:r.body,platforms:[r.service],done:r.status==="sent",buffer:true})});return out}
// Everyone posts to the same channels, so any two posts can clash, and a Buffer post belongs to whoever planned that time.
function build(D,gap){
  const items=D.slots.map(s=>({id:s.id,t:+new Date(s.starts_at),title:s.title,platforms:s.platforms||[],done:s.done,who:s.owner}));
  groupBuffer(D.buffer).forEach(g=>{
    const plan=items.filter(i=>!i.buffer&&!i.inBuffer&&Math.abs(i.t-g.t)<=45*MIN).sort((a,b)=>Math.abs(a.t-g.t)-Math.abs(b.t-g.t))[0];
    if(plan){plan.inBuffer=g.done?"sent":"scheduled";plan.done=plan.done||g.done}else items.push(g)});
  items.sort((a,b)=>a.t-b.t);
  items.forEach(i=>i.clash=clashes(items.filter(x=>x!==i),i.t,gap).length>0);
  // Buffer has been refusing a second Short within 24 hours. Flagged ones go up in YouTube Studio, so they don't count.
  let last=-Infinity;items.forEach(i=>{if(!i.platforms.includes("youtube"))return;i.ytExtra=i.t-last<24*36e5;if(!i.ytExtra)last=i.t});
  return items}
const clashes=(items,t,gap)=>items.filter(i=>Math.abs(i.t-t)<gap);
function freeTime(items,t,gap){for(let k=0;k<=7*96;k++){const x=t+k*15*MIN;if(!clashes(items,x,gap).length)return x}return null}
function parseTimes(v){const a=String(v).split(/[,;\s]+/).filter(Boolean).map(x=>{const m=/^(\d{1,2})(?:[:.](\d{2}))?$/.exec(x);return m&&+m[1]<24&&+(m[2]||0)<60?pad(+m[1])+":"+(m[2]||"00"):null});
  return a.length>12||a.includes(null)?null:[...new Set(a)].sort()}
// Calendar steps, not 24 h steps, so 18:00 stays 18:00 across a clock change.
function repeats(start,rule){const n={once:1,daily7:7,weekly4:4,weekly12:12}[rule]||1,step=rule==="daily7"?1:7;
  return Array.from({length:n},(_,i)=>{const d=new Date(start);d.setDate(d.getDate()+i*step);return d})}

/* ---- page ---- */
function mount(root,opt={}){
  let D=null,items=[],err="",week=0,busy=false,armed="",pick=0,pickTitle="",pickWho="me";
  const gap=()=>(D?D.gap:GAP)*36e5;
  const q=s=>root.querySelector(s);
  const person=id=>(D&&D.members.find(m=>m.user_id===id))||{name:"Someone",role:"friend"};
  const label=i=>i.buffer?"In Buffer":i.who===D.me&&SHARED?"You":person(i.who).name;
  root.innerHTML=`<h2>Shorts</h2>
  <p class="warn" data-err role="alert" hidden></p>
  <div data-main hidden>
    <p class="note" data-local hidden>Only on this device for now. Your friend will see it once the hub runs on your server.</p>
    <p data-next style="font-size:18px;margin:12px 0"></p>
    <div class="row" style="margin-top:18px"><h3 data-range style="margin:0 auto 0 0"></h3><button class="s" data-w="-1" aria-label="Previous week">←</button><button class="s" data-w="0">This week</button><button class="s" data-w="1" aria-label="Next week">→</button></div>
    <p class="muted" style="margin:4px 0">Tap a time to book it.</p><div class="legend" data-legend></div>
    <div class="week" data-week></div>
    <details class="card how" data-more style="margin-top:14px"><summary>Other time, repeat or platforms</summary><form data-add style="margin-top:10px">
      <div class="f"><label data-whobox>Who posts<select name="who"></select></label><label>Day<input name="date" type="date" required></label><label>Time<input name="time" type="time" required></label>
      <label>Repeat<select name="rep"><option value="once">Just once</option><option value="daily7">Every day, 7 days</option><option value="weekly4">Every week, 4 weeks</option><option value="weekly12">Every week, 12 weeks</option></select></label></div>
      <label style="margin-top:10px">Video<input name="title" maxlength="200" placeholder="What if everything you touch sticks to you" autocomplete="off"></label>
      <div class="checks" style="margin-top:6px">${Object.keys(PLAT).map(p=>`<label><input type="checkbox" name="plat" value="${p}" checked>${PLAT[p]}</label>`).join("")}</div>
      <p data-hint role="status" style="margin:6px 0 10px"></p>
      <div class="row"><button class="p" data-save>Add to timetable</button></div></form></details>
    <details class="card how" data-setbox style="margin-top:14px"><summary>Change the times to pick from</summary><form data-set style="margin-top:10px"><div class="f">${DAYS.map(x=>`<label>${x}<input name="times" autocomplete="off" placeholder="18:00, 21:00"></label>`).join("")}<label>Hours apart, at least<input name="gap" type="number" min="0.25" max="24" step="0.25"></label></div><button class="p" style="margin-top:12px">Save times</button></form></details>
    <div class="row muted" data-foot style="margin-top:10px"></div>
  </div>`;
  const F=q("[data-add]");
  const soon=new Date(Date.now()+36e5);F.date.value=day(soon);F.time.value=pad(soon.getHours())+":00";

  function chosen(){if(!F.date.value||!F.time.value)return null;const [y,m,d]=F.date.value.split("-").map(Number),[h,n]=F.time.value.split(":").map(Number);const x=new Date(y,m-1,d,h,n);return isNaN(x)?null:x}
  const whoSel=()=>SHARED?D.me:F.who.value||"me";
  function hint(){const el=q("[data-hint]"),t=chosen();el.className="";if(!D||!t){el.textContent="";return}
    const all=repeats(t,F.rep.value),bad=all.filter(x=>clashes(items,+x,gap()).length);
    if(+t<Date.now()-5*MIN){el.className="muted";el.textContent="That time has already passed.";return}
    if(!bad.length){el.className="pos";el.textContent=all.length>1?`All ${all.length} times are free.`:"That time is free.";return}
    el.className="warn";
    if(all.length>1){el.textContent=`${bad.length} of ${all.length} times are too close to another post: ${bad.slice(0,3).map(x=>x.toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short"})).join(", ")}${bad.length>3?" and more":""}.`;return}
    const c=clashes(items,+t,gap()).sort((a,b)=>Math.abs(a.t-t)-Math.abs(b.t-t))[0],f=freeTime(items,+t,gap());
    el.innerHTML=`Too close to ${c.buffer?"a post in Buffer":esc(label(c)==="You"?"your post":label(c))} at ${hm(new Date(c.t))}. `+(f?`<button type="button" class="s" data-use="${f}">Use ${day(new Date(f))===day(t)?"":esc(new Date(f).toLocaleDateString("en-GB",{weekday:"short"}))+" "}${hm(new Date(f))}</button>`:"")}

  function slotHtml(i){const p=person(i.who),mine=!i.buffer&&(!SHARED||i.who===D.me),cls=i.buffer?"w-buffer":p.role==="owner"?"w-owner":"w-friend";
    return `<div class="slot ${cls}${i.done?" done":""}${i.clash&&!i.done?" clash":""}"><b>${hm(new Date(i.t))}</b><span>${esc(label(i))}</span>${i.title?`<span class="muted">${esc(i.title.length>90?i.title.slice(0,88)+"…":i.title)}</span>`:""}
    <span class="muted">${i.platforms.map(x=>esc(PLAT[x]||x)).join(", ")}</span>${i.done?`<span class="pos">Posted</span>`:i.inBuffer?`<span class="muted">Scheduled in Buffer</span>`:""}${i.clash&&!i.done?`<span class="warn">Too close to another post</span>`:""}${i.ytExtra&&!i.done&&!i.inBuffer&&!i.buffer?`<span class="muted">Within 24 hours of another YouTube video, so Buffer may refuse it. If so, use <a href="https://studio.youtube.com" target="_blank" rel="noopener">YouTube Studio</a>.</span>`:""}
    ${mine?`<div class="row">${i.inBuffer==="sent"?"":`<button data-done="${esc(i.id)}">${i.done?"Not posted yet":"Mark posted"}</button>`}<button data-del="${esc(i.id)}">${armed===i.id?"Sure?":"Delete"}</button></div>`:""}</div>`}

  const at=(d,hhmm)=>{const [h,m]=hhmm.split(":").map(Number);return new Date(d.getFullYear(),d.getMonth(),d.getDate(),h,m)};
  function timesHtml(d){const open=(D.times[(d.getDay()+6)%7]||[]).map(t=>+at(d,t)).filter(t=>t>Date.now()&&!clashes(items,t,gap()).length);
    if(!open.length)return "";
    const chosen=open.includes(pick);
    return `<div class="picks">${open.map(t=>`<button data-pick="${t}" aria-pressed="${t===pick}">${hm(new Date(t))}</button>`).join("")}</div>`+(chosen?`<form class="slot" data-book>${SHARED?"":`<select data-pw aria-label="Who posts">${D.members.map(m=>`<option value="${esc(m.user_id)}"${m.user_id===pickWho?" selected":""}>${esc(m.name)}</option>`).join("")}</select>`}<input data-pt maxlength="200" placeholder="Which video? (optional)" aria-label="Video" value="${esc(pickTitle)}" autocomplete="off"><button class="p">Book ${hm(new Date(pick))}</button></form>`:"")}

  function draw(){
    const e=q("[data-err]");e.hidden=!err;e.textContent=err;
    q("[data-main]").hidden=!D;
    if(!D)return;
    items=build(D,gap());
    q("[data-local]").hidden=SHARED;q("[data-whobox]").hidden=SHARED;
    if(!SHARED){const v=F.who.value;F.who.innerHTML=D.members.map(m=>`<option value="${esc(m.user_id)}">${esc(m.name)}</option>`).join("");if(v)F.who.value=v}
    const nx=items.find(i=>!i.done&&i.t>Date.now());
    q("[data-next]").innerHTML=nx?`Next up: <b>${esc(label(nx))}</b>, ${esc(new Date(nx.t).toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"short"}))} at <b>${hm(new Date(nx.t))}</b>`:"Nothing planned yet.";
    const now=new Date(),mon=new Date(now.getFullYear(),now.getMonth(),now.getDate()-(now.getDay()+6)%7+week*7),today=day(now);
    const days=Array.from({length:7},(_,k)=>new Date(mon.getFullYear(),mon.getMonth(),mon.getDate()+k));
    const sh=d=>d.toLocaleDateString("en-GB",{day:"numeric",month:"short"});q("[data-range]").textContent=sh(days[0])+" to "+sh(days[6]);
    q("[data-legend]").innerHTML=D.members.map(m=>`<span class="${m.role==="owner"?"w-owner":"w-friend"}"><span class="dot"></span>${esc(m.name)}</span>`).join("")+(D.buffer.length?`<span class="w-buffer"><span class="dot"></span>In Buffer, nobody planned it</span>`:"");
    q("[data-week]").innerHTML=days.map(d=>{const k=day(d),a=items.filter(i=>day(new Date(i.t))===k);
      return `<div class="day${k===today?" today":""}${k<today?" past":""}${a.length?"":" empty"}"><h4>${esc(d.toLocaleDateString("en-GB",{weekday:"short",day:"numeric"}))}${k>=today?`<button data-day="${k}" aria-label="Other time on ${k}">+</button>`:""}</h4>${a.map(slotHtml).join("")}${timesHtml(d)}</div>`}).join("");
    const Z=q("[data-set]");if(!Z.contains(document.activeElement)){[...Z.querySelectorAll("[name=times]")].forEach((x,k)=>x.value=(D.times[k]||[]).join(", "));Z.gap.value=D.gap}
    const left=SHARED?ls.get("shortsLocal",{slots:[]}).slots.filter(s=>s.owner==="me").length:0;
    q("[data-foot]").innerHTML=SHARED?`${left?`<button class="s" data-move>Copy ${left} post${left>1?"s":""} planned on this device</button>`:""}${D.bufferOn===false?"":`<button class="s" data-sync>Update from Buffer</button>`}${D.bufferOn==null?"":`<button class="s" data-key>${D.bufferOn?"Change Buffer key":"Connect Buffer"}</button>`}<a href="https://publish.buffer.com" target="_blank" rel="noopener">Open Buffer</a><button class="s" data-out>Log out</button><span data-syncmsg></span>`
      :`<button class="s" data-rename>Change friend's name</button>${opt.friendPage?`<span>Your friend's page will be <a href="${esc(opt.friendPage)}">here</a>. It has Shorts and Bricks only.</span>`:""}`;
    if(SHARED&&opt.friendPage)q("[data-foot]").insertAdjacentHTML("beforeend",`<span><a href="${esc(opt.friendPage)}">See what your friend sees</a></span>`);
    hint()}

  async function load(){
    try{D=await store.load();err=""}
    catch(e){err=e instanceof TypeError?"No connection to the timetable. Showing the last version loaded.":e.message}
    draw()}
  async function act(f){if(busy)return false;busy=true;let ok=true;try{await f()}catch(e){ok=false;err=e instanceof TypeError?"No connection, so that wasn't saved.":e.status===409?"Not saved: that exact time was just taken. Pick another one.":"Not saved: "+e.message}
    busy=false;const keepErr=err;await load();if(!ok){err=keepErr;draw()}return ok}
  async function sync(manual){if(!SHARED)return;if(!manual&&Date.now()-ls.get("bufferSync",0)<15*MIN)return;
    const say=t=>{const m=q("[data-syncmsg]");if(m&&manual)m.textContent=t};say("Checking Buffer…");
    try{await call("buffer/sync",{method:"POST",body:{}});ls.set("bufferSync",Date.now());await load();say("Up to date with Buffer.")}
    catch(e){say(e.status===503?"Buffer isn't connected yet.":"Buffer update failed: "+e.message)}}

  F.addEventListener("input",hint);
  F.addEventListener("submit",async e=>{e.preventDefault();const t=chosen();if(!t)return;
    const base={owner:whoSel(),title:F.title.value.trim(),platforms:[...F.querySelectorAll("[name=plat]:checked")].map(x=>x.value)};
    if(await act(()=>store.add(repeats(t,F.rep.value).map(d=>Object.assign({},base,{starts_at:d.toISOString()}))))){F.title.value="";F.rep.value="once";hint()}});
  q("[data-set]").addEventListener("submit",e=>{e.preventDefault();const Z=e.target,t=[...Z.querySelectorAll("[name=times]")].map(x=>parseTimes(x.value)),g=+Z.gap.value;document.activeElement.blur();
    if(t.includes(null)||!(g>=.25&&g<=24)){err="Write times like 12:00, 18:00 (up to 12 a day), and a gap between 0.25 and 24 hours.";draw();return}
    act(()=>store.settings(t,g))});
  q("[data-week]").addEventListener("input",e=>{if(e.target.matches("[data-pt]"))pickTitle=e.target.value;if(e.target.matches("[data-pw]"))pickWho=e.target.value});
  q("[data-week]").addEventListener("submit",async e=>{if(!e.target.matches("[data-book]"))return;e.preventDefault();const t=pick;
    if(await act(()=>store.add([{owner:SHARED?D.me:pickWho,title:pickTitle.trim(),platforms:Object.keys(PLAT),starts_at:new Date(t).toISOString()}]))){pick=0;pickTitle="";draw()}});
  root.addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;const d=b.dataset;
    if(d.w!=null){week=d.w==="0"?0:week+ +d.w;draw()}
    else if(d.pick){pick=pick===+d.pick?0:+d.pick;draw();if(pick)q("[data-book]").scrollIntoView({block:"nearest"})}
    else if(d.day){q("[data-more]").open=true;F.date.value=d.day;hint();F.scrollIntoView({block:"center"});F.time.focus()}
    else if(d.use){const x=new Date(+d.use);F.date.value=day(x);F.time.value=hm(x);hint()}
    else if(d.done){const i=items.find(x=>x.id===d.done);if(i)act(()=>store.set(i.id,{done:!i.done}))}
    else if(d.del){if(armed!==d.del){armed=d.del;draw();setTimeout(()=>{if(armed===d.del){armed="";draw()}},4000)}else{armed="";act(()=>store.del(d.del))}}
    else if(d.sync!=null)sync(true)
    else if(d.out!=null){b.disabled=true;HubSync.logout().catch(x=>{err=x.message;draw()})}
    else if(d.key!=null){b.outerHTML=`<form data-keyform class="row"><input type="password" class="inl" style="width:220px" autocomplete="off" aria-label="Buffer key" placeholder="Paste the Buffer key"><button class="s">Save</button><span>Make one under <a href="https://publish.buffer.com/settings/api" target="_blank" rel="noopener">Buffer, Settings, API</a>. Leave it empty to disconnect.</span></form>`;q("[data-keyform] input").focus()}
    else if(d.move!=null){const l=ls.get("shortsLocal",{slots:[]}),mine=l.slots.filter(s=>s.owner==="me");
      act(async()=>{await store.add(mine);l.slots=l.slots.filter(s=>s.owner!=="me");ls.set("shortsLocal",l)})}
    else if(d.rename!=null){const cur=person("friend").name;b.outerHTML=`<form data-nameform class="row"><input class="inl" style="width:140px" maxlength="40" aria-label="Friend's name" value="${esc(cur)}"><button class="s">Save</button></form>`;q("[data-nameform] input").focus()}});
  root.addEventListener("submit",e=>{if(!e.target.matches("[data-nameform]"))return;e.preventDefault();const v=e.target.querySelector("input").value.trim();if(v)localStore.edit(d=>{d.friend=v});load()});
  root.addEventListener("submit",e=>{if(!e.target.matches("[data-keyform]"))return;e.preventDefault();const key=e.target.querySelector("input").value.trim();
    act(()=>call("buffer/key",{method:"PUT",body:{key}})).then(ok=>{if(ok&&key)sync(true)})});
  // Don't redraw under someone who is typing or about to confirm a delete.
  const idle=()=>!document.hidden&&!busy&&!armed&&!pick&&!root.contains(document.activeElement&&document.activeElement.matches("input,select")?document.activeElement:null);
  if(SHARED)setInterval(()=>{if(idle())load()},3e4);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden){load();sync()}});
  load().then(()=>sync())}
return{mount,_test:{groupBuffer,build,clashes,freeTime,repeats,parseTimes}}})();
