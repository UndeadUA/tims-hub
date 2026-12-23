// Outlines your own listings that have been online for 30 days or more, the
// same limit the hub uses for "Repost or drop the price".
//
// It only adds a style sheet, so Vinted redrawing the list can't lose the
// outlines, and nothing on the page is clicked or changed.
(() => {
  const REPOST_AFTER_DAYS = 30;
  const listings = new Map(); // id -> { live, uploaded }
  const sheet = document.createElement("style");

  function draw() {
    const now = Date.now() / 1000;
    let css = "";
    for (const [id, item] of listings) {
      const days = Math.floor((now - item.uploaded) / 86400);
      if (!item.live || !(days >= REPOST_AFTER_DAYS)) continue;
      const card = `[data-testid="product-item-id-${id}"]`;
      css += `${card}{position:relative;outline:3px solid #007782;outline-offset:4px;border-radius:8px}
${card}::after{content:"Repost · ${days} days";position:absolute;top:8px;right:8px;z-index:5;pointer-events:none;padding:3px 9px;border-radius:999px;background:#007782;color:#fff;font:600 12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
`;
    }
    sheet.textContent = css;
    if (!sheet.isConnected) (document.head || document.documentElement).appendChild(sheet);
  }

  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || e.data.type !== "vra-listing-dates" || !Array.isArray(e.data.items)) return;
    for (const { id, live, uploaded } of e.data.items) {
      if (/^\d+$/.test(id)) listings.set(id, { live: live === true, uploaded: Number(uploaded) });
    }
    draw();
  });
})();
