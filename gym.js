// Gym tab: a weekly training schedule, the workout for each day, and logging.
// The program itself is personal, so it lives in this device's data (and backups), never in this repo.
//   gymplan/main  {name, notes, workouts:[{name, items:[{n, s, r, less}]}], times:[{from, note, days:{1:{t,m}}}]}
//   gymdays/DATE  {done, w, t, m} | {off, to} | {t, m, w}   changes to a single day
window.HubGym=(()=>{
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const pad=n=>String(n).padStart(2,"0");
const day=d=>d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
const parse=s=>{const [y,m,d]=s.split("-").map(Number);return new Date(y,m-1,d,12)};
const plus=(s,n)=>{const d=parse(s);d.setDate(d.getDate()+n);return day(d)};
const dow=s=>parse(s).getDay()||7;
const monday=s=>plus(s,1-dow(s));
const nice=(s,o)=>parse(s).toLocaleDateString("en-GB",o||{weekday:"long",day:"numeric",month:"long"});
const end=(t,m)=>{const [h,q]=t.split(":").map(Number),x=(h*60+q+m)%1440;return pad(Math.floor(x/60))+":"+pad(x%60)};
const DAYS=["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];

/* ---- schedule logic, no page access ---- */
const timesOn=(plan,d)=>(plan.times||[]).filter(v=>v.from<=d).sort((a,b)=>a.from<b.from?1:-1)[0]||null;
// Every training day up to `to`. Workouts take turns, and a missed or skipped day doesn't use up a turn.
function sessions(plan,recs,to,today){
  const n=(plan.workouts||[]).length,starts=(plan.times||[]).map(v=>v.from).concat(Object.keys(recs)).sort(),out=[];
  if(!starts.length)return out;
  let turn=0;
  for(let d=starts[0];d<=to;d=plus(d,1)){
    const r=recs[d]||{},v=timesOn(plan,d),base=v&&v.days&&v.days[dow(d)];
    if(r.off){out.push({d,off:true,to:r.to||""});continue}
    const t=r.t||(base&&base.t),m=r.m||(base&&base.m);
    if(!t)continue;
    const w=n?(r.w??turn)%n:null,state=r.done?"done":d<today?"missed":"planned";
    if(n&&state!=="missed")turn=(w+1)%n;
    out.push({d,t,m,w,state})}
  return out}
// "3 × 8–12" -> {sets:3, top:12}
const target=s=>{const m=String(s||"").match(/(\d+)\s*[x×*]\s*(\d+)(?:\s*[-–]\s*(\d+))?/i);return m?{sets:+m[1],top:+(m[3]||m[2])}:null};
const itemsToText=a=>(a||[]).map(i=>[i.n,i.s,i.r].filter((x,k)=>k<2||x).join(" | ")+(i.less?" | less":"")).join("\n");
const textToItems=t=>t.split("\n").map(l=>l.split("|").map(x=>x.trim())).filter(p=>p[0]).map(p=>{
  const less=p.length>2&&/^less$/i.test(p[p.length-1]);if(less)p.pop();
  const i={n:p[0],s:p[1]||"",r:p[2]||""};if(less)i.less=true;return i});

/* ---- page ---- */
let api,top,edit,file,week=null,moving=null,draft={},editKey=null;
const plan=()=>api.S.gymplan.find(x=>x.id==="main")||null;
const recs=()=>{const o={};api.S.gymdays.forEach(r=>o[r.id]=r);return o};
const savePlan=ch=>{const p=Object.assign({workouts:[],times:[]},plan(),ch);delete p.id;return api.put("gymplan","main",p)};
const saveDay=(d,o)=>api.put("gymdays",d,o);
const wName=(p,w)=>w==null||!p.workouts[w]?"Training":p.workouts[w].name;
const nextOf=(p,today)=>sessions(p,recs(),plus(today,60),today).find(s=>s.state==="planned")||null;
function lastLog(ex){return api.S.workouts.filter(w=>w.ex===ex).sort((a,b)=>b.createdAt-a.createdAt)[0]}

function exercise(it,i,live){
  const l=lastLog(it.n),tg=target(it.s),got=l&&target(l.sr),ready=tg&&got&&got.top>=tg.top&&got.sets>=tg.sets;
  const last=l?`Last: ${l.kg!=null?l.kg+" kg ":""}${esc(l.sr||"")}${ready?` <b class="pos">${it.less?"take less help":"add weight"}</b>`:""}`:"";
  const f=(k,label,ph)=>`<input class="inl" data-gk="${k}" data-gi="${i}" inputmode="decimal" aria-label="${esc(it.n)}, ${label}" placeholder="${ph}" value="${esc(draft[k+i]||"")}">`;
  return `<li class="gex"><span><b>${esc(it.n)}</b><br><small class="muted">${esc(it.s)}${it.r?" · rest "+esc(it.r):""}${last?"<br>"+last:""}</small></span>${live?f("kg","weight in kg","kg")+f("rp","reps","reps"):""}</li>`}

function nextCard(p,today){
  const all=sessions(p,recs(),today,today),now=all.find(s=>s.d===today&&s.state),s=nextOf(p,today),v=timesOn(p,today);
  const done=now&&now.state==="done"?`<p class="pos"><b>Done for today.</b></p>`:"";
  if(!s)return `<div class="card">${done}<h3>No training planned</h3><p class="muted">${esc(v&&v.note||"Pick your days and times below.")}</p></div>`;
  const live=s.d===today,w=p.workouts[s.w],k=Math.round((parse(s.d)-parse(today))/864e5);
  return `<div class="card">${done}<p class="muted" style="margin:0">${live?"Today":k===1?"Tomorrow":esc(nice(s.d))}</p>
    <div class="big gtime">${s.t}<span> to ${end(s.t,s.m)}</span></div>
    <p style="margin:6px 0 12px">Be at the gym at <b>${s.t}</b> and train for <b>${s.m} min</b>.</p>
    ${p.workouts.length>1?`<label style="max-width:260px;margin-bottom:10px">Workout<select data-gw="${s.d}">${p.workouts.map((x,i)=>`<option value="${i}" ${i===s.w?"selected":""}>${esc(x.name)}</option>`).join("")}</select></label>`:w?`<h3>${esc(w.name)}</h3>`:""}
    ${w?`<ul class="list">${w.items.map((it,i)=>exercise(it,i,live)).join("")}</ul>`:`<p class="muted">Add your exercises under Program.</p>`}
    ${live?`<p class="muted">Reps: the lowest number you got in any set. Leave a line empty if you didn't do it.</p>`:""}
    <div class="row" style="margin-top:12px">${live?`<button class="p" data-gfinish="${s.d}">Finish workout</button><button data-gskip="${s.d}">Skip today</button>`:done?"":`<button data-gnow="${s.d}">Train today instead</button>`}</div></div>`}

function dayCell(p,d,today,s){
  const isM=moving&&moving.d===d,act=s&&!s.off;
  const form=isM?`<form class="slot" data-gmove="${d}"><label>Day<input type="date" name="d" value="${d<today?today:d}" min="${today}" required></label><label>Time<input type="time" name="t" value="${esc(moving.t)}" required></label><label>Minutes<input name="m" type="number" min="5" max="300" value="${moving.m}" required></label><div class="row"><button class="p s">Save</button><button type="button" class="s" data-gcancel="1">Cancel</button></div><span class="warn" data-gerr></span></form>`:"";
  const slot=!act?(s&&s.off?`<span class="muted">${s.to?"Moved to "+esc(nice(s.to,{weekday:"short",day:"numeric",month:"short"})):"Skipped"}</span>`:""):
    `<div class="slot ${s.state==="done"?"done":""}" style="--who:${s.state==="done"?"var(--ok)":s.state==="missed"?"var(--soft)":"var(--red)"}"><b>${s.t}–${end(s.t,s.m)}</b><span>${esc(wName(p,s.w))}${s.state==="done"?" · done":s.state==="missed"?" · missed":""}</span><div class="row">${
      s.state==="planned"?`<button class="s" data-gedit="${d}" data-t="${s.t}" data-m="${s.m}">Move</button><button class="s" data-gskip="${d}">Skip</button>`:
      s.state==="missed"?`<button class="s" data-gdone="${d}">I went</button>`:`<button class="s" data-gundo="${d}">Undo</button>`}</div></div>`;
  return `<div class="day ${d===today?"today":""} ${d<today&&!act?"past empty":""}"><h4>${nice(d,{weekday:"short",day:"numeric",month:"short"})}${!act&&d>=today&&!isM?`<button data-gedit="${d}" data-t="" data-m="60" aria-label="Add training on ${esc(nice(d))}">+</button>`:""}</h4>${isM?form:slot}</div>`}

function weekCard(p,today){
  const a=week||monday(today),b=plus(a,6),list=sessions(p,recs(),b,today).filter(s=>s.d>=a),real=list.filter(s=>!s.off),v=timesOn(p,b);
  return `<div class="card"><div class="row"><h3 style="margin:0 auto 0 0">${a===monday(today)?"This week":nice(a,{day:"numeric",month:"short"})+" to "+nice(b,{day:"numeric",month:"short"})}</h3><span class="muted">${real.filter(s=>s.state==="done").length} of ${real.length} done</span><button class="s" data-gweek="-7" aria-label="Previous week">←</button><button class="s" data-gweek="7" aria-label="Next week">→</button></div>
    ${v&&v.note?`<p class="muted" style="margin:8px 0 0">${esc(v.note)}</p>`:""}
    <div class="week">${[0,1,2,3,4,5,6].map(i=>{const d=plus(a,i);return dayCell(p,d,today,list.find(s=>s.d===d))}).join("")}</div></div>`}

function timesRows(v){return DAYS.map((n,i)=>{const x=v&&v.days&&v.days[i+1];return `<div class="gday"><label class="gchk"><input type="checkbox" name="on${i+1}" ${x?"checked":""}>${n}</label><input type="time" name="t${i+1}" value="${x?x.t:"17:00"}" aria-label="${n} start time"><input type="number" name="m${i+1}" min="5" max="300" value="${x?x.m:60}" aria-label="${n} minutes"></div>`}).join("")}
function editCards(p,today){
  const v=p&&timesOn(p,today)||p&&(p.times||[]).slice().sort((a,b)=>a.from<b.from?-1:1)[0],ver=(p&&p.times||[]).slice().sort((a,b)=>a.from<b.from?-1:1);
  return `<div class="grid"><div class="card"><h3>My gym times</h3><p class="muted">Day, start time and minutes. Set a later start date to plan ahead, for example when school starts.</p>
    <form id="gymTimes">${timesRows(v)}<label style="max-width:220px;margin-top:10px">Starting<input type="date" name="from" value="${today}" required></label><div class="row" style="margin-top:10px"><button class="p">Save times</button></div></form>
    ${ver.length?`<ul class="list" style="margin-top:12px">${ver.map(x=>`<li><span>From ${esc(nice(x.from,{day:"numeric",month:"short",year:"numeric"}))}: ${Object.keys(x.days||{}).map(k=>`${DAYS[k-1].slice(0,3)} ${esc(x.days[k].t)}`).join(", ")||"no days set"}</span><button class="s" data-gver="${x.from}" aria-label="Delete these times">×</button></li>`).join("")}</ul>`:""}</div>
  <div class="card"><h3>Program</h3><p class="muted">One exercise per line: name | sets × reps | rest. Workouts take turns, and a missed day doesn't use up a turn.</p>
    <form id="gymProg">${(p&&p.workouts||[]).concat({name:"",items:[]}).map((w,i,a)=>`<div style="margin-bottom:12px"><label>${i===a.length-1?"New workout":"Workout "+(i+1)}<input name="wn${i}" value="${esc(w.name)}" placeholder="Name, e.g. Workout A" autocomplete="off"></label><textarea name="wi${i}" rows="${Math.max(3,w.items.length+1)}" aria-label="Exercises" placeholder="Bench press | 3 × 8–12 | 2 min" style="margin-top:6px">${esc(itemsToText(w.items))}</textarea></div>`).join("")}
    <label>Rules and notes<textarea name="notes" rows="4">${esc(p&&p.notes||"")}</textarea></label>
    <div class="row" style="margin-top:10px"><button class="p">Save program</button><button type="button" data-gload="1">${p?"Replace with a plan file":"Load a plan file"}</button></div></form></div></div>`}

function render(){
  if(!api)return;
  const today=day(new Date()),p=plan();
  top.innerHTML=p?nextCard(p,today)+weekCard(p,today)+(p.notes?`<details class="card how"><summary>Rules and technique</summary><p style="white-space:pre-wrap;margin:8px 0 0">${esc(p.notes)}</p></details>`:""):
    `<div class="card"><h3>No program on this device yet</h3><p class="muted">Load your plan file, or type your times and exercises below.</p><button class="p" data-gload="1">Load a plan file</button></div>`;
  // Only redraw the forms when the plan changes, so logging a set doesn't wipe half-typed edits.
  const key=JSON.stringify(p)+today;if(key!==editKey){editKey=key;edit.innerHTML=editCards(p,today)}}

function move(from,to,t,m){
  const today=day(new Date()),p=plan(),rs=recs(),all=sessions(p,rs,to>from?to:from,today),src=all.find(s=>s.d===from&&!s.off);
  if(from!==to&&all.some(s=>s.d===to&&!s.off))return "You already train that day.";
  const o={t,m},w=(rs[from]||{}).w;if(w!=null)o.w=w;
  const v=timesOn(p,from),planned=v&&v.days&&v.days[dow(from)];
  if(from!==to&&src)saveDay(from,planned?{off:true,to}:{});
  saveDay(to,o);return ""}

function click(e){
  const b=e.target.closest("button");if(!b)return;const g=b.dataset,today=day(new Date()),p=plan();
  if(g.gload)return file.click();
  if(g.gver){savePlan({times:p.times.filter(x=>x.from!==g.gver)});return}
  if(g.gweek){week=plus(week||monday(today),+g.gweek);moving=null;return render()}
  if(g.gedit){const v=timesOn(p,today),d=v&&Object.values(v.days||{})[0];moving={d:g.gedit,t:g.t||(d?d.t:"17:00"),m:+g.m||60};return render()}
  if(g.gcancel){moving=null;return render()}
  if(g.gskip){saveDay(g.gskip,{off:true});return}
  if(g.gundo){const r=recs()[g.gundo];saveDay(g.gundo,{t:r.t,m:r.m,w:r.w});return}
  const at=d=>sessions(p,recs(),d,today).find(s=>s.d===d&&!s.off);
  if(g.gdone){const s=at(g.gdone);saveDay(s.d,{done:true,w:s.w,t:s.t,m:s.m});return}
  if(g.gnow){const n=new Date(),s=at(g.gnow);move(g.gnow,today,pad(n.getHours())+":"+pad(n.getMinutes()),s.m);return}
  if(g.gfinish){const s=at(g.gfinish),w=p.workouts[s.w];
    (w?w.items:[]).forEach((it,i)=>{const kg=api.num(draft["kg"+i]),rp=api.num(draft["rp"+i]);if(kg==null&&rp==null)return;
      const tg=target(it.s);api.add("workouts",{ex:it.n,kg,sr:rp!=null?(tg?tg.sets:1)+"×"+rp:"",day:s.d})});
    draft={};saveDay(s.d,{done:true,w:s.w,t:s.t,m:s.m})}}

function submit(e){
  e.preventDefault();const f=e.target,x=n=>f.elements[n].value.trim();
  if(f.dataset.gmove){const err=move(f.dataset.gmove,x("d"),x("t"),+x("m"));if(err){f.querySelector("[data-gerr]").textContent=err;return}moving=null;return render()}
  if(f.id==="gymTimes"){const days={};for(let i=1;i<8;i++)if(f.elements["on"+i].checked&&x("t"+i))days[i]={t:x("t"+i),m:+x("m"+i)||60};
    savePlan({times:((plan()||{}).times||[]).filter(v=>v.from!==x("from")).concat({from:x("from"),days})});api.toast("Times saved.")}
  if(f.id==="gymProg"){const ws=[];for(let i=0;f.elements["wn"+i];i++){const items=textToItems(x("wi"+i)),name=x("wn"+i);if(name||items.length)ws.push({name:name||"Workout "+(i+1),items})}
    savePlan({workouts:ws,notes:x("notes")});api.toast("Program saved.")}}

// A plan file replaces the whole program. The normal import on the Tools tab only fills gaps.
async function loadFile(){const f=file.files[0];file.value="";if(!f)return;
  try{const j=JSON.parse(await f.text()),m=(j.data||j).gymplan.main;if(!Array.isArray(m.workouts)||!Array.isArray(m.times))throw 0;
    await api.put("gymplan","main",m);api.toast("Program loaded.")}
  catch(e){api.toast("That file isn't a gym plan.")}}

function mount(el,a){api=a;
  file=document.createElement("input");file.type="file";file.accept=".json,application/json";file.hidden=true;file.addEventListener("change",loadFile);document.body.appendChild(file);
  el.innerHTML=`<div id="gymTop" class="gstack"></div>`;top=el.firstChild;edit=a.edit;
  el.addEventListener("click",click);edit.addEventListener("click",click);
  el.addEventListener("submit",submit);edit.addEventListener("submit",submit);
  el.addEventListener("input",e=>{const g=e.target.dataset;if(g.gk)draft[g.gk+g.gi]=e.target.value});
  el.addEventListener("change",e=>{const d=e.target.dataset.gw;if(d){draft={};const r=Object.assign({},recs()[d]);delete r.id;saveDay(d,Object.assign(r,{w:+e.target.value}))}});
  render()}
// Today's training for the Home screen, or null.
function todayLine(){if(!api)return null;const p=plan(),t=day(new Date());if(!p)return null;
  const s=sessions(p,recs(),t,t).find(x=>x.d===t&&x.state==="planned");return s?`Gym today ${s.t} to ${end(s.t,s.m)}: ${wName(p,s.w)}`:null}
return{mount,render,todayLine,sessions,textToItems,itemsToText,target}})();
