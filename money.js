// Money tab: what Dad owes, and the Revolut connection that keeps it up to date.
//   debts/ID  {type:"owe"|"paid", amt, date, note, src:"hand"|"notes"|"bank"|"move", pot:"own"?}
//   Two totals: the main one, and pot "own" for things Tim bought for their own use. A move is one entry in each, "move-X-a" and "move-X-b".
//   Entries from the bank have the id "bank-" + transaction id.
// Amounts and names live in the private data on the server, never in this repo. Reading the bank is in server/bank.py.
window.HubMoney=(()=>{
const EB="https://enablebanking.com/";
let api,out,list,box,info=null,busy=false,msg="",drawn="",all=false;
const today=()=>api.localDate();
const nice=s=>!s?"no date":new Date(s+"T12:00").toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"});
const when=t=>new Date(t*1000).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});
// Sums in cents, so 0.1 + 0.2 stays 0.30.
const owed=(D,pot)=>D.filter(x=>(x.pot||"")===(pot||"")).reduce((t,x)=>t+(x.type==="paid"?-1:1)*Math.round((x.amt||0)*100),0)/100;

/* ---- reading Tim's own notes, no page access ----
   Blocks are split by ****, newest first. Each starts from "Последняя запись: X" and lists what changed:
     Магазины: 1,20+3=4,20         adds           eBay: 20 снял, 15 отправил      adds one, takes off the other
     Отправил: 100+100=200         takes off      -300                                 as written
   A line with only a date, like 31.12.2026, dates the block it stands in. Lines like "Итого: …=…" are the notes' own sums. They are only used to check the result. Everything is in cents.
   A sum that doesn't start from a main total, like 50+7,50=57,50, is the running total of Tim's own things. */
const NUM=/[+-]?\s*\d+(?:[.,]\d+)?/g;
const add=t=>(t.match(NUM)||[]).reduce((n,x)=>n+Math.round(parseFloat(x.replace(/\s/g,"").replace(",","."))*100),0);
function readBlock(text){
  const b={start:null,date:"",items:[],sums:[],free:[],odd:[]},L=text.split("\n").map(l=>l.trim()).filter(Boolean);
  for(let i=0;i<L.length;i++){
    const d=L[i].match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    if(d&&+d[1]>0&&+d[1]<32&&+d[2]>0&&+d[2]<13){b.date=`${d[3]}-${d[2].padStart(2,"0")}-${d[1].padStart(2,"0")}`;continue}
    let m=L[i].match(/^([^\d+:=-][^:=]*):\s*(.*)$/),label=m?m[1].trim():"",rest=m?m[2]:L[i];
    if(m&&!rest&&L[i+1]&&/^[\d+-]/.test(L[i+1]))rest=L[++i];
    const right=rest.includes("=")?add(rest.split("=").pop()):null;
    if(/^последняя запись/i.test(label)){b.start=add(rest);continue}
    if(/^итого/i.test(label)||!label&&right!=null){b.sums.push(right??add(rest));if(!label)b.free.push(rest);continue}
    if(!label&&!/^[+-]\s*\d[\d.,\s]*$/.test(rest)){b.odd.push(L[i]);continue}
    let any=false;
    rest.replace(/\([^)]*\)/g,"").split(/,\s+/).forEach(part=>{
      const left=part.split("=")[0];if(!/\d/.test(left))return;any=true;
      const sent=/отправил/i.test(label)||/отправил/i.test(part)&&!/не\s+отправил/i.test(part),c=add(left)*(sent?-1:1);
      if(right!=null&&Math.abs(right)!==Math.abs(c))b.odd.push(L[i]);
      if(c)b.items.push({c,note:(label?label+": ":"")+part.trim()})});
    if(!any)b.odd.push(L[i])}
  return b}
// "10+(2*1,50)=13" -> [1000,150,150], or null if it doesn't add up.
function terms(line){const [l,r]=line.split("="),t=l.replace(/(\d+)\s*\*\s*(\d+(?:[.,]\d+)?)/g,(m,n,x)=>Array(Math.min(+n,60)).fill(x).join("+")).match(NUM)||[],T=t.map(add);
  return !/[*/]/.test(l.replace(/\d+\s*\*\s*\d/g,""))&&T.reduce((a,b)=>a+b,0)===add(r)?T:null}
// Follows the blocks that continue from the current total. Older versions of a block, which nothing continues from, drop out.
function readNotes(text,now,empty,ownNow=0){
  const B=text.split(/\*{3,}/).map(readBlock).filter(b=>b.items.length);if(!B.length)return{error:"I can't find any entries in that text."};
  const first=B[B.length-1].start,opening=empty&&first?first:0,out=[],odd=[];let own=ownNow,at=empty?opening:now,left=B.slice();
  if(B.length===1&&B[0].start==null)B[0].start=at;
  for(;;){const b=left.find(x=>x.start===at);if(!b)break;
    const end=at+b.items.reduce((t,x)=>t+x.c,0);
    if(b.sums.length&&!b.sums.includes(end))return{error:`The entries after ${sum(at)} add up to ${sum(end)}, but your notes say something else. Check that part.`};
    const mains=[at];b.items.forEach(x=>mains.push(mains[mains.length-1]+x.c));
    b.free.filter(l=>!mains.includes(add((l.match(NUM)||["0"])[0]))).forEach(l=>{const T=terms(l),end=T&&T.reduce((a,c)=>a+c,0);
      if(!T||own&&end!==own&&T[0]!==own){odd.push(l);return}
      if(end!==own){(own?T.slice(1):T).forEach(c=>c&&out.push({c,own:true,note:"My own things",date:b.date}));own=end}});
    left=left.slice(0,left.indexOf(b));odd.push(...b.odd);
    // The next block can also start from a sum in the middle of this one. Then it lists the rest of this one again.
    let cut=b.items.length;
    if(!left.some(x=>x.start===end))b.items.reduce((t,x,i)=>{t+=x.c;if(b.sums.includes(t)&&left.some(y=>y.start===t))cut=i+1;return t},at);
    out.push(...b.items.slice(0,cut).map(x=>({...x,date:b.date})));at+=b.items.slice(0,cut).reduce((t,x)=>t+x.c,0)}
  if(!out.length&&B[0].start+B[0].items.reduce((t,x)=>t+x.c,0)===now)return{error:"Everything in these notes is already in here."};
  if(!out.length)return{error:`Your notes start from ${sum(B[B.length-1].start||0)}, but the total here is ${sum(now)}. Fix the total first, then paste again.`};
  return{opening,items:out,end:at,own,odd}}
const daysLeft=()=>info&&info.connected&&info.until?Math.floor((new Date(info.until)-Date.now())/864e5):null;
const sum=(c,cur)=>new Intl.NumberFormat("de-DE",{style:"currency",currency:cur||"EUR"}).format(c/100);

function render(){
  if(!api)return;const {S,esc,eur}=api,D=S.debts,n=owed(D),own=owed(D,"own");
  const paid=D.filter(x=>x.type==="paid"&&!x.pot&&x.src!=="move").sort((a,b)=>String(b.date).localeCompare(String(a.date))||(b.createdAt||0)-(a.createdAt||0))[0];
  out.innerHTML=`<p class="muted" style="margin:0">${n<0?"You owe Dad":"Dad owes you"}</p><div class="big gtime">${eur(Math.abs(n))}</div>
    <p class="muted" style="margin:6px 0 0">${!D.length?"Start with what Dad owes you right now.":paid?`Last payment: ${eur(paid.amt)}${paid.date?" on "+esc(nice(paid.date)):""}.`:"No payment from Dad yet."}</p>${own?`<div class="kv" style="margin-top:10px"><span>For my own things, counted separately</span><b>${eur(own)}</b></div>`:""}`;
  const L=D.slice().sort((a,b)=>String(b.date).localeCompare(String(a.date))||(b.createdAt||0)-(a.createdAt||0));
  list.innerHTML=(L.slice(0,all?undefined:12).map(x=>`<li><span>${esc(x.note||(x.pot==="own"?"My own things":x.type==="paid"?"Dad paid":"Dad owes me"))}<br><small class="muted">${esc(nice(x.date))}${x.src==="bank"?" · from Revolut":x.src==="notes"?" · from your notes":""}${x.pot==="own"?" · my own things":""}</small></span><b class="${x.type==="paid"?"pos":""}">${x.type==="paid"?"−":"+"}${eur(x.amt)}</b><button class="s" data-ddel="${esc(x.id)}" aria-label="Delete">×</button></li>`).join("")||`<li class="muted">Nothing yet.</li>`)+
    (!all&&L.length>12?`<li><button class="s" data-all="1">Show all ${L.length}</button></li>`:"");
  renderBank()}

function setup(){const back=location.origin+"/hub/api/bank/callback",home=location.origin+"/hub/";
  return `<p>Revolut has no direct connection for private accounts. A licensed service called Enable Banking can read yours for free, as long as it's your own account. It can only read, never send money.</p>
    <p class="muted">This probably needs a normal Revolut account, not an under-18 one. Until then, paste your notes on the left.</p>
    <details class="how"><summary>Set it up once (best on your PC)</summary><ol>
      <li>Create an account at <a href="${EB}" target="_blank" rel="noopener">Enable Banking</a> (press Get Started), then open <b>API applications</b> in its Control Panel.</li>
      <li>Add an application. Pick <b>Production</b> and keep the default private key option. Any name will do.</li>
      <li>Redirect URL: <span class="out" style="display:block;overflow-wrap:anywhere">${api.esc(back)}</span></li>
      <li>For the privacy and terms addresses, enter <span class="out" style="display:block;overflow-wrap:anywhere">${api.esc(home)}</span></li>
      <li>Press Register. Your browser downloads a <b>.pem</b> file. It's a secret key, so don't send it to anyone, not even in a chat.</li>
      <li>On the new application, press <b>Activate by linking accounts</b> and pick Revolut.</li>
      <li>Choose the .pem file here and press Save.</li></ol></details>
    <form id="bankApp" class="f" style="margin-top:12px"><label>Key file (.pem)<input type="file" name="key" accept=".pem" required></label>
      <label>Application ID<input name="id" autocomplete="off" placeholder="filled in from the file name" required></label>
      <div class="row"><button class="p">Save</button></div></form>`}

function txRow(t){const {S,esc,eur}=api,e=S.debts.find(x=>x.id==="bank-"+t.id),plus=t.cents>0;
  const act=t.currency!=="EUR"?"":e?`<span class="pill" style="flex:none">${e.type==="paid"?"Dad paid":"Dad owes me"}</span><button class="s" data-ddel="${esc(e.id)}">Undo</button>`:
    `<button class="s" data-tx="${esc(t.id)}">${plus?"Dad paid me":"Dad owes me this"}</button>`;
  return `<li style="flex-wrap:wrap"><span style="min-width:150px">${esc(t.name||t.note||"Transaction")}<br><small class="muted">${esc(nice(t.day))}${t.name&&t.note?" · "+esc(t.note):""}</small></span><b class="${plus?"pos":""}">${esc(sum(t.cents,t.currency))}</b>${act}</li>`}

function bankHtml(){const {esc}=api;
  if(!window.HubSync||!HubSync.on)return `<p class="muted">This works on your own website, once you're logged in there.</p>`;
  if(!info)return `<p class="muted">${msg?esc(msg):"Loading…"}</p>`;
  const err=(msg||info.error)?`<p class="warn">${esc(msg||info.error.text)}</p>`:"",off=`<button class="s" data-boff="1">Disconnect</button>`;
  if(!info.app)return err+setup();
  const go=`<button class="p" data-bgo="1" ${busy?"disabled":""}>${busy?"One moment…":info.connected?"Connect again":"Connect Revolut"}</button>`;
  if(!info.connected)return `${err}<p>The key is saved. Now allow the hub to read your account. Revolut asks you to confirm in its app.</p><div class="row">${go}${off}</div>`;
  const left=daysLeft(),ended=info.error&&info.error.ended||left!=null&&left<0,r=info.rule||{},names=[...new Set(info.tx.filter(t=>t.cents>0&&t.name).map(t=>t.name))];
  return `${err}${(info.balances||[]).map(b=>`<div class="kv"><span>Revolut balance</span><b>${esc(sum(b.cents,b.currency))}</b></div>`).join("")}
    <div class="kv"><span>Last checked</span><b>${info.at?esc(when(info.at)):"not yet"}</b></div>
    ${left!=null?`<div class="kv"><span>Permission</span><b class="${left<8?"warn":""}">${ended?"has ended":`${left} days left`}</b></div>`:""}
    <div class="row" style="margin:12px 0">${ended||left!=null&&left<15?go:""}<button class="s" data-bsync="1" ${busy?"disabled":""}>${busy?"Checking…":"Check now"}</button>${off}</div>
    <form id="bankRule"><div class="f"><label>Dad's name, as Revolut shows it<input name="name" list="bankNames" autocomplete="off" value="${esc(r.name||"")}" placeholder="First name and surname"></label>
      <label>Count payments from<input type="date" name="since" value="${esc(r.since||today())}" required></label></div>
      <datalist id="bankNames">${names.map(n=>`<option value="${esc(n)}">`).join("")}</datalist><div class="row" style="margin-top:10px"><button class="p">Save</button></div></form>
    <p class="muted">${r.name?`Money from ${esc(r.name)} counts as paid back by itself. If one was a gift, delete it from the list.`:"Enter Dad's name, and what he sends you counts as paid back by itself."}</p>
    <h3 style="margin-top:16px">Latest transactions</h3><ul class="list">${info.tx.slice(0,30).map(txRow).join("")||`<li class="muted">None yet.</li>`}</ul>`}
// Only redraw when something changed, so a background refresh doesn't wipe half-typed text.
function renderBank(){const h=bankHtml();if(h!==drawn){drawn=h;box.innerHTML=h}}

async function load(){if(!window.HubSync||!HubSync.on)return;
  try{info=await HubSync.call("bank");msg=""}catch(e){if(!info)msg=e.message}render();api.changed()}
async function act(f){if(busy)return;busy=true;msg="";renderBank();let bad="";
  try{await f()}catch(e){bad=e.message}
  busy=false;await load();if(bad){msg=bad;renderBank()}else HubSync.run()}
const sync=()=>act(()=>HubSync.call("bank/sync",{method:"POST",body:{}}));
// Opening the tab is enough: it checks by itself when the last check is over an hour old.
async function open(){if(location.hash!=="#money")return;await load();
  if(info&&info.connected&&!(info.error&&info.error.ended)&&Date.now()/1000-Math.max(info.at||0,info.tried||0)>3600)sync()}

// Notes are shown as a result first and saved with a second tap.
let found=null;
function showNotes(f){const o=f.querySelector("[data-found]"),D=api.S.debts,{esc}=api;
  found=readNotes(f.elements.text.value,Math.round(owed(D)*100),!D.length,Math.round(owed(D,"own")*100));
  o.innerHTML=found.error?`<p class="warn">${esc(found.error)}</p>`:`<p><b>${found.items.length} entries.</b> The main total goes from ${sum(found.opening||Math.round(owed(D)*100))} to <b>${sum(found.end)}</b>${found.own?`, your own things are at <b>${sum(found.own)}</b>`:""}.</p>${found.odd.length?`<p class="warn">I'm not sure about: ${esc(found.odd.join(" / "))}</p>`:""}<button type="button" class="p" data-addnotes="1">Add them</button>`}
async function addNotes(b){const D=api.S.debts;if(!found||found.error)return;const F=found,f=b.form;found=null;
  let t=Date.now();const put=(c,note,own,date)=>api.put("debts","notes-"+t.toString(36),{type:c>0?"owe":"paid",amt:Math.abs(c)/100,date:date||"",note,src:"notes",createdAt:t++,...(own?{pot:"own"}:{})});
  if(!D.length&&F.opening)await put(F.opening,"Total before these notes");
  for(const x of F.items)await put(x.c,x.note,x.own,x.date);
  f.reset();f.querySelector("[data-found]").innerHTML="";api.toast(`Added ${F.items.length} entries.`)}

function click(e){const b=e.target.closest("button");if(!b)return;const g=b.dataset;
  if(g.addnotes)return addNotes(b);
  if(g.all){all=true;return render()}
  if(g.ddel){const m=g.ddel.match(/^(move-.+-)[ab]$/);return m?["a","b"].forEach(k=>api.del("debts",m[1]+k)):api.del("debts",g.ddel)}
  if(g.tx){const t=info.tx.find(x=>x.id===g.tx);return api.put("debts","bank-"+t.id,{type:t.cents>0?"paid":"owe",amt:Math.abs(t.cents)/100,date:t.day,note:t.name||t.note,src:"bank",createdAt:Date.now()})}
  if(g.bsync)return sync();
  if(g.bgo)return act(async()=>{const r=await HubSync.call("bank/connect",{method:"POST",body:{}});location.href=r.url});
  if(g.boff){if(!g.armed){g.armed="1";b.textContent="Tap again to disconnect";return}
    return act(async()=>{const r=await HubSync.call("bank",{method:"DELETE",body:{}});api.toast(r.told?"Revolut is disconnected.":"Forgotten here. Also remove the permission in Revolut's settings.")})}}

function submit(e){e.preventDefault();const f=e.target,x=n=>f.elements[n].value.trim();
  if(f.id==="debtForm"){const a=api.num(x("amt")),er=f.querySelector("[data-err]");er.textContent="";
    if(a==null||a<=0){er.textContent="Enter an amount above 0.";return}
    const k=x("type"),o={amt:Math.round(a*100)/100,date:x("date")||today(),note:x("note"),src:"hand"};
    if(k==="move"){const id="move-"+Date.now().toString(36),m={...o,src:"move",createdAt:Date.now(),note:"Moved to my own things"+(o.note?": "+o.note:"")};
      api.put("debts",id+"-a",{...m,type:"paid"});api.put("debts",id+"-b",{...m,type:"owe",pot:"own"})}
    else api.add("debts",{...o,type:k.replace("own-",""),...(k.startsWith("own-")?{pot:"own"}:{})});f.elements.amt.value=f.elements.note.value=""}
  if(f.id==="noteForm")showNotes(f);
  if(f.id==="bankApp"){const file=f.elements.key.files[0],id=x("id");act(async()=>HubSync.call("bank/app",{method:"PUT",body:{id,key:await file.text()}}))}
  if(f.id==="bankRule"){const r={name:x("name"),since:x("since")};act(()=>HubSync.call("bank/rule",{method:"PUT",body:r}))}}

function mount(el,a){api=a;
  el.innerHTML=`<div class="grid"><div class="card"><div data-o></div>
    <form id="debtForm" style="margin-top:14px"><div class="f"><label>What happened<select name="type"><option value="owe">Dad owes me</option><option value="paid">Dad paid me</option><option value="own-owe">I bought something for myself</option><option value="own-paid">Dad paid for my own things</option><option value="move">Move from main to my own things</option></select></label>
      <label>Amount (€)<input name="amt" inputmode="decimal" autocomplete="off" required></label><label>Date<input name="date" type="date" value="${today()}"></label><label>What for<input name="note" autocomplete="off"></label></div>
      <div class="row" style="margin-top:10px"><button class="p">Add</button><span class="warn" data-err></span></div></form>
    <details class="how" style="margin-top:12px"><summary>Paste my notes</summary><form id="noteForm"><p class="muted">Paste the newest part, starting with "Последняя запись". Or paste everything, parts that are already in here are skipped.</p>
      <textarea name="text" rows="8" aria-label="Your notes" required></textarea><div class="row" style="margin-top:10px"><button class="p">Read notes</button></div><div data-found></div></form></details>
    <h3 style="margin-top:18px">History</h3><ul class="list" data-l></ul></div>
    <div class="card"><h3>Revolut</h3><div data-b></div></div></div>`;
  out=el.querySelector("[data-o]");list=el.querySelector("[data-l]");box=el.querySelector("[data-b]");
  el.addEventListener("click",click);el.addEventListener("submit",submit);
  // The key file is named after the application ID.
  el.addEventListener("change",e=>{if(e.target.name==="key"&&e.target.files[0]){const m=e.target.files[0].name.match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/i);if(m)e.target.form.elements.id.value=m[0]}});
  el.addEventListener("input",e=>{if(e.target.name==="text"){found=null;e.target.form.querySelector("[data-found]").innerHTML=""}});
  window.addEventListener("hashchange",open);document.addEventListener("visibilitychange",()=>{if(!document.hidden)open()});
  render();load().then(open)}
// For the Home screen: the sum, and a line when the connection needs attention.
const homeStat=()=>{const n=api?owed(api.S.debts):0;return n?[api.eur(Math.abs(n)),n>0?"Dad owes you":"you owe Dad"]:null};
const homeLine=()=>{const d=daysLeft();if(d==null)return null;return info.error&&info.error.ended||d<0?"Revolut is no longer connected. Connect it again.":d<8?`The Revolut connection ends in ${d} days. Renew it.`:null};
return{mount,render,homeStat,homeLine,owed,readNotes}})();
