// LEGO tab, Sales by year: every sale, not only LEGO, in groups you can open, like the old Sales Ledger page.
// Reads the same "lego" items as the Stock list. A sale that isn't LEGO has kind "other".
window.HubSales=(()=>{
let api,el,edit;
const F={year:"",kind:"",plat:"",by:"year",sort:"new",q:""},open={},limit={};
const PAGE=50,MON=["January","February","March","April","May","June","July","August","September","October","November","December"];
const isOther=p=>p.kind==="other";
const yearOf=p=>/^\d{4}/.test(p.date||"")?p.date.slice(0,4):"";
const plat=p=>p.platform||"Other";
const sales=()=>api.S.lego.filter(p=>p.status==="Sold");
const many=(n,w)=>`${n} ${w}${n===1?"":"s"}`;
// Earnings only count sales with a buy price. The others are reported next to it, never as pure profit.
function sum(a){const o={n:a.length,rev:0,cost:0,earn:0,known:0,knownRev:0};
  a.forEach(p=>{o.rev+=p.sold||0;const e=api.profit(p);if(e!=null){o.earn+=e;o.cost+=p.buy+(p.fees||0);o.known++;o.knownRev+=p.sold}});
  o.missing=o.n-o.known;return o}
const earned=s=>s.known?`<span class="${s.earn>=0?"pos":"neg"}">${api.eur(s.earn)}</span>`:"–";
const ORDER={new:(a,b)=>String(b.date||"").localeCompare(String(a.date||"")),old:(a,b)=>String(a.date||"9").localeCompare(String(b.date||"9")),
  price:(a,b)=>(b.sold||0)-(a.sold||0),earn:(a,b)=>(api.profit(b)??-1e9)-(api.profit(a)??-1e9),name:(a,b)=>String(a.name).localeCompare(String(b.name))};
const GROUP={year:p=>yearOf(p),month:p=>yearOf(p)?String(p.date).slice(0,7):"",plat};
const label=k=>!k?"No date":F.by==="month"?MON[+k.slice(5)-1]+" "+k.slice(0,4):k;
const picked=()=>{const q=F.q.trim().toLowerCase();return sales().filter(p=>(!F.kind||(F.kind==="other")===isOther(p))&&(!F.plat||plat(p)===F.plat)&&(!q||(p.name+" "+(p.ref||"")+" "+(p.note||"")).toLowerCase().includes(q)))};
const safe=u=>/^https:\/\//i.test(u||"")?u:"";

function table(a,k){const {esc,eur,profit}=api,n=limit[k]||PAGE;
  return `<div class="scroll"><table><thead><tr><th>Item</th><th>Sold on</th><th class="n">Bought</th><th class="n">Sold for</th><th class="n">Earned</th><th></th></tr></thead><tbody>${a.slice(0,n).map(p=>{const e=profit(p),u=safe(p.link);
    return `<tr><td>${u?`<a href="${esc(u)}" target="_blank" rel="noopener">${esc(p.name)}</a>`:esc(p.name)}${isOther(p)?' <span class="pill">Not LEGO</span>':""}</td><td style="white-space:nowrap">${esc(p.date||"–")}<br><small class="muted">${esc(plat(p))}</small></td><td class="n">${eur(p.buy)}</td><td class="n">${eur(p.sold)}</td><td class="n ${e==null?"":e>=0?"pos":"neg"}">${eur(e)}</td><td class="n"><button class="s" data-edit="${esc(p.id)}">Edit</button></td></tr>`}).join("")}</tbody></table></div>${a.length>n?`<button class="s" data-more="${esc(k)}" style="margin-top:8px">Show more</button>`:""}`}

function draw(){
  if(!api)return;const {esc,eur,stat}=api,all=picked(),now=api.localDate().slice(0,4);
  const years=[...new Set(all.map(yearOf).concat(sales().map(yearOf)))].sort().reverse();
  if(F.year&&!years.includes(F.year))F.year="";
  const rows=F.year?all.filter(p=>yearOf(p)===F.year):all,s=sum(rows);
  el.querySelector("[data-years]").innerHTML=[["","All years"]].concat(years.filter(Boolean).map(y=>[y,y])).map(([v,t])=>`<button data-year="${v}" aria-pressed="${v===F.year}">${t}</button>`).join("");
  const plats=[...new Set(sales().map(plat))].sort(),ps=el.querySelector("[name=plat]");
  if(document.activeElement!==ps)ps.innerHTML=`<option value="">All platforms</option>`+plats.map(p=>`<option ${p===F.plat?"selected":""}>${esc(p)}</option>`).join("");
  const when=F.year?"in "+F.year:"all time";
  el.querySelector("[data-stats]").innerHTML=stat(eur(s.rev),"sales "+when)+stat(s.known?eur(s.earn):"–",`earned${s.missing?`, on ${s.known} of ${many(s.n,"sale")}`:" after buy price"}`)+stat(String(s.n),"sold "+when)+stat(s.n?eur(s.rev/s.n):"–","average sale");
  el.querySelector("[data-miss]").innerHTML=s.missing?`${many(s.missing,"sale")} worth ${eur(s.rev-s.knownRev)} ${s.missing===1?"has":"have"} no buy price, so ${s.missing===1?"it isn't":"they aren't"} in the earnings. <a href="#lego" data-fill="1">Fill in</a>`:"";
  // Years next to each other
  el.querySelector("[data-cmp]").innerHTML=years.length?`<table><thead><tr><th>Year</th><th class="n">Sold</th><th class="n">Sales</th><th class="n">Cost</th><th class="n">Earned</th></tr></thead><tbody>${years.map(y=>{const t=sum(all.filter(p=>yearOf(p)===y));
    return `<tr><td>${y?`<a href="#lego" data-year="${y}"><b>${y}</b></a>${y===now?' <small class="muted">so far</small>':""}`:"No date"}</td><td class="n">${t.n}</td><td class="n">${eur(t.rev)}</td><td class="n">${t.known?eur(t.cost):"–"}</td><td class="n">${earned(t)}${t.missing?`<br><small class="muted">${t.missing} without cost</small>`:""}</td></tr>`}).join("")}</tbody></table>`:"";
  // Groups
  const g={};rows.slice().sort(ORDER[F.sort]).forEach(p=>(g[GROUP[F.by](p)]=g[GROUP[F.by](p)]||[]).push(p));
  const keys=Object.keys(g).sort();if(F.by!=="plat")keys.reverse();
  const box=el.querySelector("[data-groups]");
  box.innerHTML=keys.map((k,i)=>{const id=F.by+":"+k,t=sum(g[k]),o=open[id]??(i===0||!!F.q.trim());
    return `<details class="card sgroup" data-id="${esc(id)}" ${o?"open":""}><summary><b>${esc(label(k))}</b><span class="muted">${t.n} sold · ${eur(t.rev)}${t.known?` · ${eur(t.earn)} earned`:""}</span></summary>${table(g[k],id)}</details>`}).join("")||`<p class="muted">${sales().length?"No sales match.":"No sales yet. Add the first one above."}</p>`}

function mount(root,a){api=a;el=root;
  el.innerHTML=`<div class="card">
    <div class="row" style="justify-content:space-between"><h3>Sales by year</h3><button class="p" data-add="1">Add a sale</button></div>
    <div class="subnav" data-years style="margin-top:4px"></div>
    <div class="stats" data-stats style="margin-top:8px"></div>
    <p class="muted" data-miss style="margin:10px 0 0"></p>
    <div class="scroll" data-cmp style="margin-top:12px"></div></div>
  <div class="f" data-filters style="margin:14px 0">
    <label>Group by<select name="by"><option value="year">Year</option><option value="month">Month</option><option value="plat">Platform</option></select></label>
    <label>Sort by<select name="sort"><option value="new">Newest first</option><option value="old">Oldest first</option><option value="price">Highest price</option><option value="earn">Most earned</option><option value="name">Name</option></select></label>
    <label>Show<select name="kind"><option value="">Everything</option><option value="lego">LEGO only</option><option value="other">Not LEGO</option></select></label>
    <label>Platform<select name="plat"></select></label>
    <label>Search<input name="q" type="search" autocomplete="off"></label></div>
  <div data-groups style="display:grid;gap:10px"></div>`;
  el.querySelector("[data-filters]").addEventListener("input",e=>{F[e.target.name]=e.target.value;draw()});
  // "toggle" doesn't bubble, so listen on the way down. Closed groups stay closed when the page redraws.
  el.addEventListener("toggle",e=>{if(e.target.dataset.id)open[e.target.dataset.id]=e.target.open},true);
  el.addEventListener("click",e=>{const t=e.target.closest("[data-year],[data-more],[data-edit],[data-add],[data-fill]");if(!t)return;const d=t.dataset;
    if(d.year!=null){e.preventDefault();F.year=d.year;draw()}
    else if(d.more){limit[d.more]=(limit[d.more]||PAGE)+100;draw()}
    else if(d.edit)api.edit(d.edit);
    else if(d.fill){e.preventDefault();api.fill()}
    else api.addSale()});
  draw()}
return{mount,draw}})();
