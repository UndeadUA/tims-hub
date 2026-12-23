// Brick search: number or photo in, price pages out. The web version of the Minifig Lookup extension.
// BrickLink doesn't allow its pages inside other sites, so prices open in a new tab.
window.HubBricks=(()=>{
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const KIND={M:"Minifigure",S:"Set",P:"Part"},IMG={M:"MN",S:"SN",P:"PN"};
function kindOf(id,type){const t=String(type||"").toLowerCase();if(t==="set")return"S";if(t==="part")return"P";if(/^(mini)?fig/.test(t))return"M";
  return /^\d{4,7}-\d+$/.test(id)?"S":/^[a-z]+\d/i.test(id)?"M":"P"}
function parse(v){const id=String(v||"").trim().toLowerCase().replace(/\s+/g,"");return /^[a-z0-9_-]{2,40}$/.test(id)?id:null}
const blUrl=(id,k)=>`https://www.bricklink.com/v2/catalog/catalogitem.page?${k}=${encodeURIComponent(id)}#T=P`;
const imgUrl=(id,k)=>`https://img.bricklink.com/ItemImage/${IMG[k]}/0/${encodeURIComponent(id)}.png`;
// Phone photos are far bigger than the recogniser needs.
async function shrink(file){try{const b=await createImageBitmap(file),k=Math.min(1,1024/Math.max(b.width,b.height)),c=document.createElement("canvas");
  c.width=Math.max(1,Math.round(b.width*k));c.height=Math.max(1,Math.round(b.height*k));c.getContext("2d").drawImage(b,0,0,c.width,c.height);
  return await new Promise(r=>c.toBlob(r,"image/jpeg",.88))||file}catch(e){return file}}

function mount(root,opt={}){
  let cur=null,busy=false;const q=s=>root.querySelector(s);
  const recent=()=>{try{return JSON.parse(localStorage.getItem("hub-bricksRecent")||"[]")}catch(e){return[]}};
  root.innerHTML=`<h2>Bricks</h2><div class="card" data-scan style="margin-top:14px" hidden></div><div class="card" style="margin-top:14px"><form data-f class="row"><input name="q" style="flex:1 1 200px" placeholder="Number, like njo0109, 10178-1 or 3001" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="BrickLink number">
    <select name="k" style="width:auto" aria-label="Type"><option value="">Any type</option><option value="M">Minifigure</option><option value="S">Set</option><option value="P">Part</option></select><button class="p">Search</button><button type="button" data-photo>Photo</button></form>
    <input type="file" accept="image/*" data-file hidden><p data-msg role="status" class="muted" style="margin:10px 0 0">Type a number, or take a photo of the piece.</p><div class="cands" data-c hidden></div></div>
    <div class="card" data-out style="margin-top:14px" hidden></div><div class="row" data-r style="margin-top:14px"></div>`;
  const F=q("[data-f]"),say=(t,bad)=>{const m=q("[data-msg]");m.innerHTML=t;m.className=bad?"warn":"muted"};
  // BrickRadar is its own site with its own login, so it opens in a new tab. opt.scanner is HubShorts.scanner.
  const X=opt.scanner;let editing=false;
  function drawScan(){const el=q("[data-scan]"),edit=X.canEdit&&opt.owner;if(editing&&edit)return;editing=false;
    el.hidden=!X.url&&!edit&&!X.signedOut;
    el.innerHTML=`<h3>BrickRadar</h3>`+(X.url?`<p class="muted" style="margin:0 0 10px">Photograph a whole pile and find the pieces in it. It has its own password.</p><div class="row"><a class="btnlink" style="min-height:44px" href="${esc(X.url)}" target="_blank" rel="noopener noreferrer">Open BrickRadar</a>${edit?`<button class="s" data-scanedit>Change address</button>`:""}</div>`
      :X.signedOut?`<p class="muted" style="margin:0"><a href="#shorts">Sign in under Shorts</a> to see the link.</p>`
      :`<p class="muted" style="margin:0 0 10px">Paste its address here and a button to open it appears.</p><button class="s" data-scanedit>Add address</button>`)}
  function editScan(){editing=true;q("[data-scan]").innerHTML=`<h3>BrickRadar</h3><form data-scanform><label>Address<input name="u" type="url" inputmode="url" placeholder="https://" autocomplete="off" value="${esc(X.url)}"></label><p class="warn" data-scanerr role="alert" style="margin:6px 0"></p><div class="row"><button class="p">Save</button><button type="button" data-scancancel>Cancel</button></div></form>`;q("[data-scanform] input").focus()}
  if(X){X.watch=drawScan;drawScan();
    root.addEventListener("submit",async e=>{if(!e.target.matches("[data-scanform]"))return;e.preventDefault();
      try{await X.save(e.target.u.value);editing=false;drawScan()}catch(x){const m=q("[data-scanerr]");if(m)m.textContent=x instanceof TypeError?"No connection, so that wasn't saved.":x.message}})}
  function drawRecent(){const r=recent();q("[data-r]").innerHTML=r.length?`<span class="muted">Recent</span>`+r.map((x,i)=>`<button class="s" data-rec="${i}">${esc(x.id)}</button>`).join(""):""}
  function show(r){cur=r;const n=encodeURIComponent("LEGO "+r.id.replace(/-1$/,"")),o=q("[data-out]");o.hidden=false;
    const link=(u,t,s)=>`<a href="${esc(u)}" target="_blank" rel="noopener">${t}<small>${s}</small></a>`;
    o.innerHTML=`<div class="brick"><img alt="" src="${esc(r.img||imgUrl(r.id,r.k))}"><div><h3 style="margin:0">${esc(r.name||r.id)}</h3><p class="muted" style="margin:4px 0 8px">${KIND[r.k]} ${esc(r.id)}</p>
      ${opt.stock?`<div class="row"><button class="s" data-stock>Add to stock</button><button class="s" data-hunt>Add to hunt list</button></div>`:""}</div></div>
      <div class="links" style="margin-top:10px">${link(blUrl(r.id,r.k),"BrickLink price guide","Last 6 months of sales and what's for sale now")}${link("https://www.ebay.de/sch/i.html?_nkw="+n+"&LH_Sold=1&LH_Complete=1","eBay sold","What it went for on eBay.de")}${link("https://www.vinted.de/catalog?search_text="+n,"Vinted","Listed now")}${link("https://www.kleinanzeigen.de/s-"+encodeURIComponent("lego-"+r.id.replace(/-1$/,""))+"/k0","Kleinanzeigen","Listed now")}</div>`;
    const im=o.querySelector("img");im.addEventListener("error",()=>{im.style.visibility="hidden"});
    const l=[{id:r.id,k:r.k,name:r.name||""},...recent().filter(x=>x.id!==r.id||x.k!==r.k)].slice(0,8);try{localStorage.setItem("hub-bricksRecent",JSON.stringify(l))}catch(e){}drawRecent()}
  function cands(a){const c=q("[data-c]");c.hidden=!a.length;c.innerHTML=a.map((r,i)=>`<button type="button" data-cand="${i}" aria-pressed="${i===0}">${r.img?`<img alt="" src="${esc(r.img)}">`:""}<b>${esc(r.id)}</b><span>${esc(r.name)}</span>${r.score!=null?`<span class="muted">${Math.round(r.score*100)}% match</span>`:""}</button>`).join("");
    c.onclick=e=>{const b=e.target.closest("[data-cand]");if(!b)return;c.querySelectorAll("button").forEach(x=>x.setAttribute("aria-pressed",x===b));show(a[+b.dataset.cand])}}
  async function identify(file){if(busy||!file)return;busy=true;cands([]);say("Identifying the photo…");
    try{const fd=new FormData();fd.append("query_image",await shrink(file),"photo.jpg");
      const res=await fetch("https://api.brickognize.com/predict/",{method:"POST",body:fd});if(!res.ok)throw new Error("Brickognize answered "+res.status);
      const j=await res.json(),a=(j.items||[]).filter(i=>i&&i.id).sort((x,y)=>(y.score||0)-(x.score||0)).slice(0,4)
        .map(i=>({id:String(i.id),name:String(i.name||""),k:kindOf(String(i.id),i.type),score:typeof i.score==="number"?i.score:null,img:/^https:\/\//.test(i.img_url||"")?i.img_url:""}));
      if(!a.length)say("No match. Try a clearer photo on a plain background.",true);
      else{say(a[0].score!=null&&a[0].score<.5?"Low confidence. Check the other matches.":"Tap another match if the first one is wrong.");cands(a);show(a[0])}}
    catch(e){say(`Photo search didn't work (${esc(e instanceof TypeError?"no answer from Brickognize":e.message)}). You can use <a href="https://brickognize.com/" target="_blank" rel="noopener">brickognize.com</a> and type the number here.`,true)}
    busy=false}
  F.addEventListener("submit",e=>{e.preventDefault();cands([]);let id=parse(F.q.value);if(!id){say("Use a number like njo0109 or 10178-1.",true);return}
    const k=F.k.value||kindOf(id);if(k==="S"&&/^\d+$/.test(id))id+="-1";
    say(F.k.value||k!=="P"||!/^\d{4,6}$/.test(id)?"":`Opened as a part. If ${esc(id)} is a set number, <button type="button" class="s" data-asset="${esc(id)}">show the set</button>`);show({id,k,name:""})});
  q("[data-photo]").addEventListener("click",()=>q("[data-file]").click());
  q("[data-file]").addEventListener("change",e=>{const f=e.target.files[0];e.target.value="";identify(f)});
  document.addEventListener("paste",e=>{if(!root.offsetParent)return;const f=[...(e.clipboardData&&e.clipboardData.files||[])].find(x=>x.type.startsWith("image/"));if(f){e.preventDefault();identify(f)}});
  root.addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;const d=b.dataset;
    if(d.scanedit!=null)editScan()
    else if(d.scancancel!=null){editing=false;drawScan()}
    else if(d.rec!=null){const r=recent()[+d.rec];if(r){cands([]);say("");F.q.value=r.id;show(r)}}
    else if(d.asset){say("");show({id:d.asset+"-1",k:"S",name:""})}
    else if(d.stock!=null)opt.stock(cur)
    else if(d.hunt!=null){opt.hunt(cur);b.textContent="On the hunt list";b.disabled=true}});
  drawRecent()}
return{mount,_test:{kindOf,parse,blUrl}}})();
