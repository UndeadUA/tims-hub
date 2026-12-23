// Money tab: what Dad owes, and the Revolut connection that keeps it up to date.
//   debts/ID  {type:"owe"|"paid", amt, date, note, src:"hand"|"bank"}   entries from the bank have the id "bank-" + transaction id
// Amounts and names live in the private data on the server, never in this repo. Reading the bank is in server/bank.py.
window.HubMoney=(()=>{
const EB="https://enablebanking.com/";
let api,out,list,box,info=null,busy=false,msg="",drawn="",all=false;
const today=()=>api.localDate();
const nice=s=>new Date(s+"T12:00").toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"});
const when=t=>new Date(t*1000).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});
// Sums in cents, so 0.1 + 0.2 stays 0.30.
const owed=D=>D.reduce((t,x)=>t+(x.type==="paid"?-1:1)*Math.round((x.amt||0)*100),0)/100;
const daysLeft=()=>info&&info.connected&&info.until?Math.floor((new Date(info.until)-Date.now())/864e5):null;
const sum=(c,cur)=>new Intl.NumberFormat("de-DE",{style:"currency",currency:cur||"EUR"}).format(c/100);

function render(){
  if(!api)return;const {S,esc,eur}=api,D=S.debts,n=owed(D);
  const paid=D.filter(x=>x.type==="paid").sort((a,b)=>String(b.date).localeCompare(String(a.date)))[0];
  out.innerHTML=`<p class="muted" style="margin:0">${n<0?"You owe Dad":"Dad owes you"}</p><div class="big gtime">${eur(Math.abs(n))}</div>
    <p class="muted" style="margin:6px 0 0">${!D.length?"Start with what Dad owes you right now.":paid?`Last payment: ${eur(paid.amt)} on ${esc(nice(paid.date))}.`:"No payment from Dad yet."}</p>`;
  const L=D.slice().sort((a,b)=>String(b.date).localeCompare(String(a.date))||(b.createdAt||0)-(a.createdAt||0));
  list.innerHTML=(L.slice(0,all?undefined:12).map(x=>`<li><span>${esc(x.note||(x.type==="paid"?"Dad paid":"Dad owes me"))}<br><small class="muted">${esc(nice(x.date))}${x.src==="bank"?" · from Revolut":""}</small></span><b class="${x.type==="paid"?"pos":""}">${x.type==="paid"?"−":"+"}${eur(x.amt)}</b><button class="s" data-ddel="${esc(x.id)}" aria-label="Delete">×</button></li>`).join("")||`<li class="muted">Nothing yet.</li>`)+
    (!all&&L.length>12?`<li><button class="s" data-all="1">Show all ${L.length}</button></li>`:"");
  renderBank()}

function setup(){const back=location.origin+"/hub/api/bank/callback",home=location.origin+"/hub/";
  return `<p>Revolut has no direct connection for private accounts. A licensed service called Enable Banking can read yours for free, as long as it's your own account. It can only read, never send money.</p>
    <details class="how" open><summary>Set it up once (best on your PC)</summary><ol>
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

function click(e){const b=e.target.closest("button");if(!b)return;const g=b.dataset;
  if(g.all){all=true;return render()}
  if(g.ddel)return api.del("debts",g.ddel);
  if(g.tx){const t=info.tx.find(x=>x.id===g.tx);return api.put("debts","bank-"+t.id,{type:t.cents>0?"paid":"owe",amt:Math.abs(t.cents)/100,date:t.day,note:t.name||t.note,src:"bank",createdAt:Date.now()})}
  if(g.bsync)return sync();
  if(g.bgo)return act(async()=>{const r=await HubSync.call("bank/connect",{method:"POST",body:{}});location.href=r.url});
  if(g.boff){if(!g.armed){g.armed="1";b.textContent="Tap again to disconnect";return}
    return act(async()=>{const r=await HubSync.call("bank",{method:"DELETE",body:{}});api.toast(r.told?"Revolut is disconnected.":"Forgotten here. Also remove the permission in Revolut's settings.")})}}

function submit(e){e.preventDefault();const f=e.target,x=n=>f.elements[n].value.trim();
  if(f.id==="debtForm"){const a=api.num(x("amt")),er=f.querySelector("[data-err]");er.textContent="";
    if(a==null||a<=0){er.textContent="Enter an amount above 0.";return}
    api.add("debts",{type:x("type"),amt:Math.round(a*100)/100,date:x("date")||today(),note:x("note"),src:"hand"});f.elements.amt.value=f.elements.note.value=""}
  if(f.id==="bankApp"){const file=f.elements.key.files[0],id=x("id");act(async()=>HubSync.call("bank/app",{method:"PUT",body:{id,key:await file.text()}}))}
  if(f.id==="bankRule"){const r={name:x("name"),since:x("since")};act(()=>HubSync.call("bank/rule",{method:"PUT",body:r}))}}

function mount(el,a){api=a;
  el.innerHTML=`<div class="grid"><div class="card"><div data-o></div>
    <form id="debtForm" style="margin-top:14px"><div class="f"><label>What happened<select name="type"><option value="owe">Dad owes me</option><option value="paid">Dad paid me</option></select></label>
      <label>Amount (€)<input name="amt" inputmode="decimal" autocomplete="off" required></label><label>Date<input name="date" type="date" value="${today()}"></label><label>What for<input name="note" autocomplete="off"></label></div>
      <div class="row" style="margin-top:10px"><button class="p">Add</button><span class="warn" data-err></span></div></form>
    <h3 style="margin-top:18px">History</h3><ul class="list" data-l></ul></div>
    <div class="card"><h3>Revolut</h3><div data-b></div></div></div>`;
  out=el.querySelector("[data-o]");list=el.querySelector("[data-l]");box=el.querySelector("[data-b]");
  el.addEventListener("click",click);el.addEventListener("submit",submit);
  // The key file is named after the application ID.
  el.addEventListener("change",e=>{if(e.target.name==="key"&&e.target.files[0]){const m=e.target.files[0].name.match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/i);if(m)e.target.form.elements.id.value=m[0]}});
  window.addEventListener("hashchange",open);document.addEventListener("visibilitychange",()=>{if(!document.hidden)open()});
  render();load().then(open)}
// For the Home screen: the sum, and a line when the connection needs attention.
const homeStat=()=>{const n=api?owed(api.S.debts):0;return n?[api.eur(Math.abs(n)),n>0?"Dad owes you":"you owe Dad"]:null};
const homeLine=()=>{const d=daysLeft();if(d==null)return null;return info.error&&info.error.ended||d<0?"Revolut is no longer connected. Connect it again.":d<8?`The Revolut connection ends in ${d} days. Renew it.`:null};
return{mount,render,homeStat,homeLine,owed}})();
