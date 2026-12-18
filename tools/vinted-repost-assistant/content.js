(() => {
  const STORAGE_KEY = "pendingRepost";
  const BULK_KEY = "bulkJob";
  let prefilling = false;
  const selectedItems = new Map(); // id -> {url, title}

  // ---------- generic helpers ----------

  function textMatches(el, candidates) {
    const t = (el.textContent || "").trim().toLowerCase();
    return candidates.some((c) => t === c.toLowerCase() || t.includes(c.toLowerCase()));
  }

  function isVisible(el) {
    return !!el && el.offsetParent !== null;
  }

  function findByTestId(id) {
    if (!id) return null;
    return document.querySelector(`[data-testid="${id}"]`);
  }

  // Some of Vinted's list items need a fuller pointer-event sequence than
  // a plain .click() to register — confirmed live for the category/condition
  // pickers, which use role="radio"/"checkbox" rows rather than native
  // form controls.
  function fireFullClick(el) {
    const rect = el.getBoundingClientRect();
    const opts = { bubbles: true, cancelable: true, view: window, clientX: rect.x + 5, clientY: rect.y + 5 };
    el.dispatchEvent(new PointerEvent("pointerdown", opts));
    el.dispatchEvent(new MouseEvent("mousedown", opts));
    el.dispatchEvent(new PointerEvent("pointerup", opts));
    el.dispatchEvent(new MouseEvent("mouseup", opts));
    el.dispatchEvent(new MouseEvent("click", opts));
  }

  function findClickableByText(candidates) {
    const clickables = document.querySelectorAll("button, a, [role='button']");
    for (const el of clickables) {
      if (textMatches(el, candidates)) return el;
    }
    return null;
  }

  function setNativeValue(el, value) {
    const proto =
      el.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function fetchAsDataUrl(url) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: "FETCH_IMAGE_AS_DATA_URL", url }, (res) => {
        resolve(res && res.ok ? res : null);
      });
    });
  }

  function dataUrlToFile(dataUrl, mime, name) {
    const bstr = atob(dataUrl.split(",")[1]);
    let n = bstr.length;
    const u8arr = new Uint8Array(n);
    while (n--) u8arr[n] = bstr.charCodeAt(n);
    return new File([u8arr], name, { type: mime });
  }

  // Confirmed live: the photo input (testid "add-photos-input") genuinely
  // supports multiple="true", so a single batch assignment is the correct
  // approach — the "only one photo" bug was never about how photos get
  // attached here, it was that the scraper only ever found one photo to
  // begin with (see scrapePhotos in the scraping section below).
  function attachPhotos(photos) {
    const input = findByTestId(VINTED_CONFIG.photoInputTestId) || document.querySelector(VINTED_CONFIG.photoInputSelector);
    if (!input || !photos.length) return;
    const files = photos.map((p, i) => dataUrlToFile(p.dataUrl, p.mime, `repost-${i}.jpg`));
    const dt = new DataTransfer();
    files.forEach((f) => dt.items.add(f));
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function escapeHtml(s) {
    return (s || "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  }
  function escapeAttr(s) {
    return escapeHtml(s).replace(/"/g, "&quot;");
  }

  function randomDelay(minMs, maxMs) {
    return new Promise((r) => setTimeout(r, minMs + Math.random() * (maxMs - minMs)));
  }

  function parseItemId(url) {
    const m = url.match(/\/items\/(\d+)/);
    return m ? m[1] : url;
  }

  // ---------- bulk job storage ----------

  async function getBulkJob() {
    const s = await chrome.storage.local.get(BULK_KEY);
    return s[BULK_KEY] || null;
  }
  async function setBulkJob(job) {
    await chrome.storage.local.set({ [BULK_KEY]: job });
  }
  async function clearBulkJob() {
    await chrome.storage.local.remove(BULK_KEY);
  }

  // ---------- scraping (item view page) ----------

  function scrapeFromJsonLd() {
    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (const s of scripts) {
      try {
        const data = JSON.parse(s.textContent);
        const node = Array.isArray(data) ? data.find((d) => d["@type"] === "Product") : data;
        if (node && node["@type"] === "Product") {
          return {
            title: node.name || null,
            description: node.description || null,
            price: node.offers && node.offers.price ? String(node.offers.price) : null,
            photos: Array.isArray(node.image) ? node.image : node.image ? [node.image] : [],
          };
        }
      } catch (e) {
        // not usable JSON-LD — keep looking
      }
    }
    return null;
  }

  function scrapeFromDom() {
    const title = document.querySelector("h1")?.textContent?.trim() || null;
    const priceMatch = document.body.textContent.match(/(\d+[.,]\d{2})\s?€/);
    const price = priceMatch ? priceMatch[1].replace(",", ".") : null;
    const candidates = Array.from(document.querySelectorAll("p, div"))
      .map((el) => el.textContent.trim())
      .filter((t) => t.length > 20 && t.length < 2000);
    const description = candidates.sort((a, b) => b.length - a.length)[0] || null;
    return { title, description, price };
  }

  // Confirmed live: Vinted's SEO JSON-LD only ever lists ONE photo,
  // regardless of how many the listing actually has — that was the whole
  // cause of the "only one photo" bug, nothing to do with how photos get
  // attached on the sell page. The testid'd gallery images are the real
  // source of truth.
  function scrapePhotos() {
    const imgs = document.querySelectorAll(VINTED_CONFIG.itemPhotoSelector);
    if (imgs.length) return Array.from(imgs).map((img) => img.src).filter(Boolean);
    // Fallback if the testid pattern isn't there — a generic (weaker) scan.
    return Array.from(document.querySelectorAll("img"))
      .map((img) => img.src)
      .filter((src) => src && src.startsWith("http"))
      .slice(0, 20);
  }

  // Confirmed live: matching "any div whose text starts with the label"
  // was the cause of the garbled brand/size/etc. values — it was picking
  // up a large ancestor container instead of the specific attribute row.
  // Scoping to the field's own testid'd container fixes that, but each
  // row has TWO elements sharing the same value class (label, then
  // value) — confirmed live — so take the LAST match, not the first.
  function scrapeSpecAttribute(field) {
    const cfg = VINTED_CONFIG.specFields[field];
    const container = findByTestId(cfg.testId);
    if (!container) return null;
    const valueEls = container.querySelectorAll(VINTED_CONFIG.specValueSelector);
    if (valueEls.length) return valueEls[valueEls.length - 1].textContent.trim();
    let t = container.textContent.trim();
    const label = cfg.labels.find((l) => t.startsWith(l));
    if (label) t = t.slice(label.length).trim();
    return t || null;
  }

  // Brand is rendered as a schema.org-tagged link to the brand's own
  // page, not a details-list row — confirmed live.
  function scrapeBrand() {
    const link = document.querySelector(VINTED_CONFIG.brandLinkSelector);
    if (link) return link.textContent.trim();
    // Fallback: walk up from the brand-menu icon button to the nearest
    // ancestor whose text includes more than just the button's own label.
    const btn = findByTestId(VINTED_CONFIG.brandMenuButtonTestId);
    if (!btn) return null;
    let el = btn.parentElement;
    for (let i = 0; i < 6 && el; i++) {
      const extra = el.textContent.replace(btn.textContent, "").trim();
      if (extra) return extra;
      el = el.parentElement;
    }
    return null;
  }

  function scrapeSpecs() {
    const specs = {};
    const brand = scrapeBrand();
    if (brand) specs.brand = brand;
    for (const field of Object.keys(VINTED_CONFIG.specFields)) {
      const v = scrapeSpecAttribute(field);
      if (v) specs[field] = v;
    }
    return specs;
  }

  function scrapeItem() {
    const jsonLd = scrapeFromJsonLd() || {};
    const dom = scrapeFromDom();
    const photos = scrapePhotos();
    return {
      title: jsonLd.title || dom.title,
      description: jsonLd.description || dom.description,
      price: jsonLd.price || dom.price,
      photos: photos.length ? photos : jsonLd.photos || [],
      specs: scrapeSpecs(),
    };
  }

  // ---------- review modal (single-item, manual flow) ----------

  function openReviewModal(data) {
    const overlay = document.createElement("div");
    overlay.className = "vra-overlay";
    overlay.innerHTML = `
      <div class="vra-modal">
        <h2>Review before reposting</h2>
        <p class="vra-warning">This deletes the current listing, then opens a prefilled draft. You publish it yourself — nothing here submits automatically.</p>
        <label>Title<input class="vra-title" type="text" value="${escapeAttr(data.title || "")}"></label>
        <label>Description<textarea class="vra-desc">${escapeHtml(data.description || "")}</textarea></label>
        <label>Price (€)<input class="vra-price" type="text" value="${escapeAttr(data.price || "")}"></label>
        <div class="vra-photos">${(data.photos || []).map((p) => `<img src="${p}">`).join("")}</div>
        <div class="vra-specs">${Object.entries(data.specs || {})
          .map(([k, v]) => `<span><b>${k}:</b> ${escapeHtml(v)}</span>`)
          .join("")}</div>
        <div class="vra-actions">
          <button class="vra-cancel">Cancel</button>
          <button class="vra-confirm">Confirm — delete original &amp; continue</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    overlay.querySelector(".vra-cancel").onclick = () => overlay.remove();
    overlay.querySelector(".vra-confirm").onclick = async () => {
      const confirmBtn = overlay.querySelector(".vra-confirm");
      confirmBtn.disabled = true;
      confirmBtn.textContent = "Fetching photos…";

      const finalData = {
        title: overlay.querySelector(".vra-title").value,
        description: overlay.querySelector(".vra-desc").value,
        price: overlay.querySelector(".vra-price").value,
        specs: data.specs,
        photos: [],
        savedAt: Date.now(),
      };

      for (const url of data.photos || []) {
        const res = await fetchAsDataUrl(url);
        if (res) finalData.photos.push({ dataUrl: res.dataUrl, mime: res.mime });
      }

      await chrome.storage.local.set({ [STORAGE_KEY]: finalData });
      overlay.remove();
      startDeleteFlow();
    };
  }

  // ---------- delete + navigate ----------

  // Consolidates every failure path: never leave prefill data sitting in
  // storage for a later, unrelated Sell visit to accidentally pick up —
  // that's what caused a duplicate listing to get created while the
  // original stayed untouched. Also stops a bulk queue rather than
  // leaving it stuck on an item that never actually got deleted.
  async function abortRepost(message) {
    await chrome.storage.local.remove(STORAGE_KEY);
    const job = await getBulkJob();
    if (job && job.active) await clearBulkJob();
    document.querySelector(".vra-bulk-toast")?.remove();
    alert("Repost Assistant: " + message);
  }

  function verifyNavigatedAway(originalId, timeoutMs) {
    return new Promise((resolve) => {
      const start = Date.now();
      const check = () => {
        if (parseItemId(location.href) !== originalId) {
          resolve(true);
          return;
        }
        if (Date.now() - start > timeoutMs) {
          resolve(false);
          return;
        }
        setTimeout(check, 400);
      };
      check();
    });
  }

  async function startDeleteFlow() {
    const originalId = parseItemId(location.href);

    const deleteBtn = await findVisibleDeleteButton();
    if (!deleteBtn) {
      await abortRepost(
        "couldn't find a usable Delete button, so nothing was touched — saved draft data cleared too, so it won't fill in a later listing by accident. Delete this item yourself if you still want to repost it."
      );
      return;
    }
    deleteBtn.click();

    const confirmed = await new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        const confirmBtn =
          findByTestId(VINTED_CONFIG.confirmDeleteButtonTestId) ||
          findClickableByText(VINTED_CONFIG.confirmDeleteButtonText);
        if (confirmBtn) {
          observer.disconnect();
          confirmBtn.click();
          resolve(true);
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      setTimeout(() => {
        observer.disconnect();
        resolve(false);
      }, 8000);
    });
    if (!confirmed) {
      await abortRepost(
        "clicked Delete but never saw a confirmation dialog, so I can't be sure it deleted — stopping here instead of risking a duplicate. Saved draft data cleared."
      );
      return;
    }

    // Vinted normally navigates away from a deleted item's own page —
    // treat still being on it after a few seconds as deletion having
    // failed, rather than assuming success and creating a duplicate.
    const deleted = await verifyNavigatedAway(originalId, 6000);
    if (!deleted) {
      await abortRepost(
        "the confirm dialog closed but this listing still looks live — not proceeding, to avoid creating a duplicate. Saved draft data cleared. Check the item manually."
      );
      return;
    }

    setTimeout(goToSellPage, 500);
  }

  // The delete button can exist in the DOM before it's actually visible —
  // confirmed live (a sidebar that hadn't finished rendering). Retry for a
  // few seconds before giving up rather than failing on the first check.
  async function findVisibleDeleteButton() {
    for (let i = 0; i < 6; i++) {
      const byTestId = findByTestId(VINTED_CONFIG.deleteButtonTestId);
      if (isVisible(byTestId)) return byTestId;
      const byText = findClickableByText(VINTED_CONFIG.deleteButtonText);
      if (isVisible(byText)) return byText;
      await randomDelay(600, 900);
    }
    return null;
  }

  function goToSellPage() {
    const sellLink = findClickableByText(VINTED_CONFIG.sellNavText);
    if (sellLink) sellLink.click();
    else alert("Repost Assistant: listing deleted. Click Sell yourself to start the new draft — it'll prefill automatically.");
  }

  // ---------- single-item manual button on item view page ----------

  function findExactTextButton(candidates) {
    const buttons = document.querySelectorAll("button, a, [role='button']");
    for (const el of buttons) {
      const t = (el.textContent || "").trim().toLowerCase();
      if (candidates.some((c) => t === c.toLowerCase())) return el;
    }
    return null;
  }

  function isOwnItemPage() {
    return !!findByTestId(VINTED_CONFIG.editButtonTestId) || !!findExactTextButton(VINTED_CONFIG.editButtonText);
  }

  function injectRepostButton() {
    if (document.querySelector(".vra-repost-btn")) return;
    const editBtn = findByTestId(VINTED_CONFIG.editButtonTestId) || findExactTextButton(VINTED_CONFIG.editButtonText);
    if (!editBtn) return;
    const btn = document.createElement("button");
    btn.className = "vra-repost-btn";
    btn.textContent = "🔁 Repost";
    btn.onclick = () => openReviewModal(scrapeItem());
    editBtn.insertAdjacentElement("afterend", btn);
  }

  // ---------- dressing panel (bulk selection on your own listings grid) ----------

  function looksLikeWardrobePage() {
    const links = document.querySelectorAll(VINTED_CONFIG.itemLinkSelector);
    if (links.length < VINTED_CONFIG.wardrobeItemLinkMinimum) return false;
    return !!findClickableByText(VINTED_CONFIG.editButtonText) || !!findClickableByText(VINTED_CONFIG.deleteButtonText);
  }

  function getItemCardFromLink(link) {
    let el = link;
    for (let i = 0; i < 4 && el.parentElement; i++) el = el.parentElement;
    return el;
  }

  function injectDressingPanel() {
    const links = Array.from(document.querySelectorAll(VINTED_CONFIG.itemLinkSelector));
    const seen = new Set();
    for (const link of links) {
      const id = parseItemId(link.href);
      if (seen.has(id)) continue;
      seen.add(id);
      const card = getItemCardFromLink(link);
      if (!card || card.querySelector(".vra-check")) continue;
      card.classList.add("vra-card");
      const check = document.createElement("input");
      check.type = "checkbox";
      check.className = "vra-check";
      check.onclick = (e) => {
        e.stopPropagation();
        const title = link.textContent.trim() || id;
        if (check.checked) selectedItems.set(id, { url: link.href, title });
        else selectedItems.delete(id);
        updateBulkBar();
      };
      card.appendChild(check);
    }

    if (!document.querySelector(".vra-bulk-bar")) {
      const bar = document.createElement("div");
      bar.className = "vra-bulk-bar";
      bar.innerHTML = `<span class="vra-bulk-count">0 selected</span><button class="vra-bulk-go">Repost selected</button>`;
      document.body.appendChild(bar);
      bar.querySelector(".vra-bulk-go").onclick = startBulkQueue;
    }
  }

  function updateBulkBar() {
    const bar = document.querySelector(".vra-bulk-bar");
    if (bar) bar.querySelector(".vra-bulk-count").textContent = `${selectedItems.size} selected`;
  }

  async function startBulkQueue() {
    if (!selectedItems.size) return;
    const queue = Array.from(selectedItems.entries()).map(([id, v]) => ({
      id,
      url: v.url,
      title: v.title,
      status: "pending",
    }));
    await setBulkJob({ queue, index: 0, active: true });
    location.href = queue[0].url;
  }

  // ---------- bulk step on an item page ----------

  function showBulkToast(text) {
    let toast = document.querySelector(".vra-bulk-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.className = "vra-bulk-toast";
      toast.innerHTML = `<span class="vra-bulk-toast-text"></span><button class="vra-bulk-cancel">Cancel queue</button>`;
      document.body.appendChild(toast);
      toast.querySelector(".vra-bulk-cancel").onclick = async () => {
        await clearBulkJob();
        toast.remove();
      };
    }
    toast.querySelector(".vra-bulk-toast-text").textContent = text;
  }

  async function maybeRunBulkStep() {
    const job = await getBulkJob();
    if (!job || !job.active) return;
    const current = job.queue[job.index];
    if (!current) return;
    if (parseItemId(location.href) !== current.id) return;
    if (document.querySelector(".vra-bulk-toast")) return; // already handling this item

    showBulkToast(`Reposting ${job.index + 1} of ${job.queue.length}: ${current.title}`);
    await randomDelay(1500, 4000);

    const scraped = scrapeItem();
    const photos = [];
    for (const url of scraped.photos || []) {
      const res = await fetchAsDataUrl(url);
      if (res) photos.push({ dataUrl: res.dataUrl, mime: res.mime });
    }
    await chrome.storage.local.set({
      [STORAGE_KEY]: {
        title: scraped.title,
        description: scraped.description,
        price: scraped.price,
        specs: scraped.specs,
        photos,
        savedAt: Date.now(),
      },
    });
    startDeleteFlow();
  }

  // ---------- custom dropdown auto-select (brand/size/condition/color) ----------

  function findDropdownTrigger(fieldCfg) {
    const byTestId = findByTestId(fieldCfg.testId);
    if (byTestId) return byTestId;
    const clickables = document.querySelectorAll(
      "button, [role='button'], div[tabindex], input[readonly], select"
    );
    for (const el of clickables) {
      const t = (el.textContent || el.value || el.placeholder || "").trim().toLowerCase();
      if (fieldCfg.triggerText.some((l) => t.includes(l.toLowerCase()))) return el;
    }
    return null;
  }

  // Confirmed live: three distinct interaction patterns exist (see
  // config.js comment on dropdownFields). Picking the wrong one is why
  // size never worked (it's a "grid", not role="radio") and why brand
  // never worked (it's "search" — nothing renders until you type).
  async function selectCustomDropdown(fieldCfg, valueText) {
    if (!valueText) return false;
    const trigger = findDropdownTrigger(fieldCfg);
    if (!trigger) return false;

    if (trigger.tagName === "SELECT") {
      const wanted = valueText.trim().toLowerCase();
      const option = Array.from(trigger.options).find((o) => {
        const t = o.textContent.trim().toLowerCase();
        return t === wanted || t.includes(wanted);
      });
      if (!option) return false;
      trigger.value = option.value;
      trigger.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }

    fireFullClick(trigger);
    await randomDelay(400, 800);

    if (fieldCfg.pattern === "search") {
      const input = document.querySelector(VINTED_CONFIG.categorySearchInputSelector);
      if (input) {
        const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        input.focus();
        nativeSetter.call(input, valueText);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await randomDelay(600, 900);
      }
    }

    const candidates =
      fieldCfg.pattern === "grid"
        ? document.querySelectorAll(VINTED_CONFIG.dropdownGridOptionSelector)
        : document.querySelectorAll(VINTED_CONFIG.dropdownOptionSelector);
    const wanted = valueText.trim().toLowerCase();
    const exact = Array.from(candidates).find((o) => o.textContent.trim().toLowerCase() === wanted);
    const partial = Array.from(candidates).find((o) => o.textContent.trim().toLowerCase().startsWith(wanted));
    const pick = exact || partial;
    if (!pick) {
      document.body.click(); // close the dropdown if nothing matched
      return false;
    }
    fireFullClick(pick);
    await randomDelay(300, 500);

    // Verify rather than assume — read the trigger's own value back where
    // possible (confirmed live this catches cases where the click closed
    // the panel without the value actually sticking).
    const check = findByTestId(fieldCfg.testId);
    if (check && "value" in check) return !!(check.value && check.value.trim());
    return true;
  }

  async function fillDropdowns(specs) {
    const failed = {};
    for (const [field, cfg] of Object.entries(VINTED_CONFIG.dropdownFields)) {
      const value = specs && specs[field];
      if (!value) continue;
      const ok = await selectCustomDropdown(cfg, value);
      if (!ok) failed[field] = value;
      await randomDelay(200, 500);
    }
    return failed;
  }

  // ---------- prefill on sell page ----------

  // Confirmed live: brand/size/condition/color fields don't exist in the
  // DOM at all until a category is picked — the form reveals them
  // progressively. Since category isn't auto-filled (see config.js), the
  // fill has to happen in two phases: text/photos once, then dropdowns
  // retried on every pass until category shows up, rather than attempted
  // once and given up on.
  let textFieldsFilled = false;
  let dropdownsSettled = false;

  function categoryHasBeenPicked() {
    return !!findByTestId(VINTED_CONFIG.categoryGateFieldTestId);
  }

  async function tryPrefillSellPage() {
    if (prefilling) return;
    const titleInput = findByTestId(VINTED_CONFIG.titleInputTestId) || document.querySelector(VINTED_CONFIG.titleInputSelector);
    const photoInput = findByTestId(VINTED_CONFIG.photoInputTestId) || document.querySelector(VINTED_CONFIG.photoInputSelector);
    if (!titleInput && !photoInput) return;

    const stored = await chrome.storage.local.get(STORAGE_KEY);
    const data = stored[STORAGE_KEY];
    if (!data) return;

    if (data.savedAt && Date.now() - data.savedAt > VINTED_CONFIG.pendingRepostMaxAgeMs) {
      // Stale — a category was probably never picked and the draft got
      // abandoned. Clear it rather than let it sit and prefill whatever
      // sell page gets opened next, whenever that is.
      await chrome.storage.local.remove(STORAGE_KEY);
      return;
    }

    if (dropdownsSettled) return; // everything that's going to happen has happened

    prefilling = true;

    if (!textFieldsFilled) {
      if (titleInput) setNativeValue(titleInput, data.title || "");
      const descInput =
        findByTestId(VINTED_CONFIG.descriptionInputTestId) || document.querySelector(VINTED_CONFIG.descriptionInputSelector);
      if (descInput) setNativeValue(descInput, data.description || "");
      const priceInput =
        findByTestId(VINTED_CONFIG.priceInputTestId) || document.querySelector(VINTED_CONFIG.priceInputSelector);
      if (priceInput) setNativeValue(priceInput, data.price || "");
      if (data.photos && data.photos.length) await attachPhotos(data.photos);
      textFieldsFilled = true;
    }

    if (categoryHasBeenPicked()) {
      const failedDropdowns = await fillDropdowns(data.specs);
      injectSpecsPanel(failedDropdowns);
      dropdownsSettled = true;
      await chrome.storage.local.remove(STORAGE_KEY);
      document.querySelector(".vra-category-hint")?.remove();
    } else {
      showCategoryHint(data.specs);
    }
    hookPublishButtonForQueue();

    prefilling = false;
  }

  function showCategoryHint(specs) {
    if (document.querySelector(".vra-category-hint") || !specs || !Object.keys(specs).length) return;
    const hint = document.createElement("div");
    hint.className = "vra-category-hint";
    hint.textContent = "Repost Assistant: pick a category above, then brand/size/condition/color will fill in automatically.";
    document.body.appendChild(hint);
  }

  function injectSpecsPanel(specs) {
    if (!specs || !Object.keys(specs).length) return;
    if (document.querySelector(".vra-specs-panel")) return;
    const panel = document.createElement("div");
    panel.className = "vra-specs-panel";
    panel.innerHTML =
      `<h3>Couldn't auto-set these — pick manually</h3>` +
      Object.entries(specs)
        .map(
          ([k, v]) =>
            `<div class="vra-spec-row"><span>${k}: <b>${escapeHtml(v)}</b></span><button data-copy="${escapeAttr(
              v
            )}">Copy</button></div>`
        )
        .join("") +
      `<button class="vra-dismiss">Dismiss</button>`;
    document.body.appendChild(panel);
    panel.querySelectorAll("[data-copy]").forEach((b) => {
      b.onclick = () => navigator.clipboard.writeText(b.getAttribute("data-copy"));
    });
    panel.querySelector(".vra-dismiss").onclick = () => panel.remove();
  }

  function hookPublishButtonForQueue() {
    const btn = findByTestId(VINTED_CONFIG.publishButtonTestId) || findClickableByText(VINTED_CONFIG.uploadButtonText);
    if (!btn || btn.dataset.vraHooked) return;
    btn.dataset.vraHooked = "1";
    btn.addEventListener("click", async () => {
      const job = await getBulkJob();
      if (!job || !job.active) return;
      job.queue[job.index].status = "done";
      job.index += 1;
      document.querySelector(".vra-bulk-toast")?.remove();
      if (job.index >= job.queue.length) {
        await clearBulkJob();
        return;
      }
      await setBulkJob(job);
      await randomDelay(2000, 5000);
      location.href = job.queue[job.index].url;
    });
  }

  // ---------- boot (debounced — this runs on an SPA that mutates constantly) ----------

  function boot() {
    if (isOwnItemPage()) injectRepostButton();
    if (looksLikeWardrobePage()) injectDressingPanel();
    maybeRunBulkStep();
    tryPrefillSellPage();
  }

  let bootScheduled = false;
  function scheduleBoot() {
    if (bootScheduled) return;
    bootScheduled = true;
    setTimeout(() => {
      bootScheduled = false;
      boot();
    }, 400);
  }

  boot();
  new MutationObserver(scheduleBoot).observe(document.body, { childList: true, subtree: true });
})();
