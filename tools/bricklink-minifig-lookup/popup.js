const form = document.getElementById("f");
const input = document.getElementById("q");
const msg = document.getElementById("msg");
const frame = document.getElementById("frame");
const hint = document.getElementById("hint");
const wrap = document.getElementById("wrap");
const bar = document.getElementById("bar");
const strip = document.getElementById("strip");
const photoBtn = document.getElementById("photo");
const fileInput = document.getElementById("file");

const FRAME_W = 920;
const SCALE = 780 / FRAME_W;
const POPUP_MAX = 596; // Chrome caps extension popups at 600px tall
let fallbackTimer;
let lastHeight = 0;
let lastUrl = "";

input.focus();

function say(text, bad) {
  msg.textContent = text || "";
  msg.className = bad ? "bad" : "";
}

// BrickLink sends headers that forbid being shown inside another page.
// This rule strips them, but only for frames started by this extension.
async function allowFraming() {
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [1],
    addRules: [
      {
        id: 1,
        priority: 1,
        action: {
          type: "modifyHeaders",
          responseHeaders: [
            { header: "x-frame-options", operation: "remove" },
            { header: "content-security-policy", operation: "remove" },
          ],
        },
        condition: {
          requestDomains: ["bricklink.com"],
          resourceTypes: ["sub_frame"],
          initiatorDomains: [chrome.runtime.id],
        },
      },
    ],
  });
}

function showFrame(pageHeight) {
  clearTimeout(fallbackTimer);
  lastHeight = pageHeight;
  frame.style.transform = "scale(" + SCALE + ")";
  const room = POPUP_MAX - bar.offsetHeight - (strip.hidden ? 0 : strip.offsetHeight);
  wrap.style.height = Math.min(Math.round(pageHeight * SCALE), room) + "px";
  frame.style.visibility = "visible";
  hint.hidden = true;
}

// Load a BrickLink catalog URL into the cropped viewer.
async function loadUrl(url) {
  try {
    await allowFraming();
  } catch (err) {
    say("Setup failed: " + err.message, true);
    return;
  }
  hint.textContent = "Loading…";
  hint.hidden = false;
  frame.style.visibility = "hidden";
  frame.style.transform = "scale(" + SCALE + ")";
  wrap.style.height = "70px";
  if (lastUrl === url && lastHeight) {
    showFrame(lastHeight);
    return;
  }
  lastUrl = url;
  lastHeight = 0;
  frame.src = url;
  // If the page never reports a size, show a default crop after a while
  clearTimeout(fallbackTimer);
  fallbackTimer = setTimeout(() => showFrame(540), 12000);
}

// frame.js (running inside the BrickLink page) reports how tall the
// figure + price summary region is once it has loaded
window.addEventListener("message", (e) => {
  if (e.source !== frame.contentWindow) return;
  if (e.data && e.data.type === "bl-size" && e.data.height > 0) {
    showFrame(e.data.height);
  }
});

/* ---------- search by number ---------- */

form.addEventListener("submit", (e) => {
  e.preventDefault();
  say("");
  hideStrip();

  // "NJO 0109", " njo0109 " -> "njo0109"
  const id = input.value.trim().toLowerCase().replace(/\s+/g, "");
  if (!/^[a-z0-9_-]+$/.test(id)) {
    say("Use a number like njo0109", true);
    return;
  }
  // #T=P opens the Price Guide tab directly
  loadUrl(
    "https://www.bricklink.com/v2/catalog/catalogitem.page?M=" +
      encodeURIComponent(id) +
      "#T=P"
  );
});

/* ---------- search by photo (Brickognize) ---------- */

const API = "https://api.brickognize.com/predict/";

// Shrink big phone photos before upload: faster, and plenty for recognition.
async function prepare(file) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(bmp.width * k));
    c.height = Math.max(1, Math.round(bmp.height * k));
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.88));
    return blob || file;
  } catch (e) {
    return file; // e.g. a format the browser can't decode: let the server try
  }
}

// Prefer the BrickLink link Brickognize gives; otherwise build one from type.
function bricklinkUrl(item) {
  const sites = Array.isArray(item.external_sites) ? item.external_sites : [];
  for (const s of sites) {
    try {
      const u = new URL(s.url);
      if (/(^|\.)bricklink\.com$/.test(u.hostname) && u.protocol === "https:") {
        u.hash = "T=P";
        return u.toString();
      }
    } catch (e) { /* ignore */ }
  }
  const id = String(item.id || "");
  const t = String(item.type || "").toLowerCase();
  let k;
  if (t === "set") k = "S";
  else if (t === "part") k = "P";
  else if (t === "fig" || t === "minifig" || t === "minifigure") k = "M";
  else if (/^\d+-\d+$/.test(id)) k = "S";
  else if (/^[a-z]+\d+/i.test(id)) k = "M";
  else k = "P";
  return (
    "https://www.bricklink.com/v2/catalog/catalogitem.page?" +
    k + "=" + encodeURIComponent(id) + "#T=P"
  );
}

function hideStrip() {
  strip.hidden = true;
  strip.textContent = "";
}

function openItem(item, btn) {
  strip.querySelectorAll(".cand").forEach((b) => b.setAttribute("aria-pressed", "false"));
  if (btn) btn.setAttribute("aria-pressed", "true");
  input.value = item.id || "";
  loadUrl(bricklinkUrl(item));
}

function showCandidates(items) {
  strip.textContent = "";
  items.forEach((item) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cand";
    b.setAttribute("aria-pressed", "false");
    if (typeof item.img_url === "string" && item.img_url.startsWith("https://")) {
      const img = document.createElement("img");
      img.src = item.img_url;
      img.alt = "";
      b.append(img);
    }
    const t = document.createElement("div");
    t.className = "t";
    const id = document.createElement("b");
    id.textContent = item.id || "?";
    const nm = document.createElement("span");
    const pct = typeof item.score === "number" ? " · " + Math.round(item.score * 100) + "%" : "";
    nm.textContent = (item.name || "") + pct;
    nm.title = nm.textContent;
    t.append(id, nm);
    b.append(t);
    b.addEventListener("click", () => openItem(item, b));
    strip.append(b);
  });
  const site = document.createElement("a");
  site.className = "site";
  site.href = "https://brickognize.com/";
  site.target = "_blank";
  site.rel = "noopener";
  site.textContent = "Brickognize site";
  strip.append(site);
  strip.hidden = false;
}

let identifying = false;
async function identify(file) {
  if (identifying) return;
  identifying = true;
  say("Identifying the photo…");
  hideStrip();
  try {
    const blob = await prepare(file);
    const fd = new FormData();
    fd.append("query_image", blob, "photo.jpg");
    const res = await fetch(API, { method: "POST", body: fd });
    if (!res.ok) throw new Error("Brickognize answered " + res.status);
    const data = await res.json();
    const items = (data.items || data.results || [])
      .filter((i) => i && i.id)
      .sort((a, b) => (b.score || 0) - (a.score || 0))
      .slice(0, 4);
    if (!items.length) {
      say("No match. Try a clearer photo on a plain background.", true);
      return;
    }
    showCandidates(items);
    const top = items[0];
    openItem(top, strip.querySelector(".cand"));
    say(typeof top.score === "number" && top.score < 0.5 ? "Low confidence. Check the other matches." : "");
  } catch (err) {
    say("Could not identify it: " + (err && err.message ? err.message : err), true);
  } finally {
    identifying = false;
  }
}

function firstImage(fileList) {
  for (const f of fileList || []) if (f.type && f.type.startsWith("image/")) return f;
  return null;
}

// Cmd+V / Ctrl+V anywhere in the popup, including inside the text box
document.addEventListener("paste", (e) => {
  const cd = e.clipboardData;
  if (!cd) return;
  let img = firstImage(cd.files);
  if (!img) {
    for (const it of cd.items || []) {
      if (it.kind === "file" && it.type.startsWith("image/")) { img = it.getAsFile(); break; }
    }
  }
  if (img) {
    e.preventDefault();
    identify(img);
  }
});

photoBtn.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  const f = firstImage(fileInput.files);
  fileInput.value = "";
  if (f) identify(f);
});

// Drop an image anywhere on the popup
["dragenter", "dragover"].forEach((ev) =>
  document.addEventListener(ev, (e) => { e.preventDefault(); document.body.classList.add("drag"); })
);
["dragleave", "drop"].forEach((ev) =>
  document.addEventListener(ev, (e) => { e.preventDefault(); document.body.classList.remove("drag"); })
);
document.addEventListener("drop", (e) => {
  const f = firstImage(e.dataTransfer && e.dataTransfer.files);
  if (f) identify(f);
});
