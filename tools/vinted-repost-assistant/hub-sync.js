// Collects your own listings while Vinted's profile page loads them, and sends
// them to Tim's Hub, which plans your reposts. It sends no request to Vinted.
(() => {
  const items = new Map();
  const closed = new Set();
  const seenPages = new Set();
  let timer = 0;

  window.addEventListener("message", (e) => {
    const d = e.data;
    if (e.source !== window || !d || d.type !== "vra-listing-dates" || !Array.isArray(d.items)) return;
    if (d.page === 1) {
      // The list was loaded anew, so what it held before no longer counts.
      items.clear();
      closed.clear();
      seenPages.clear();
    }
    for (const i of d.items) {
      if (/^\d+$/.test(i.id) && i.uploaded > 0 && isFinite(i.uploaded)) items.set(i.id, i);
    }
    for (const id of d.closed || []) closed.add(id);
    seenPages.add(d.page);
    if (!items.size) return;
    clearTimeout(timer);
    // Scrolling loads several pages in a row. One message is enough for them.
    timer = setTimeout(() => {
      const complete = d.pages > 0 && Array.from({ length: d.pages }, (_, n) => n + 1).every((n) => seenPages.has(n));
      chrome.runtime.sendMessage({ type: "SEND_TO_HUB", items: [...items.values()], closed: [...closed], complete });
    }, 1500);
  });
})();
