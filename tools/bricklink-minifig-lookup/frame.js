// Runs on bricklink.com pages. Does nothing unless the page is the frame
// inside this extension's popup (the iframe is named "bl-lookup").
//
// Job:
//  1. Hide anything pinned to the screen (site header, cookie banner,
//     overlays) so it can't cover the figure or the prices. This only hides
//     them visually; it does not accept or reject cookies.
//  2. Scroll so the breadcrumb/figure is at the top.
//  3. Tell the popup how tall the region from the breadcrumb down to the end
//     of the price summary is, so it can crop to exactly that. The page keeps
//     shifting as images load, so this re-measures for a while.
if (window !== window.top && window.name === "bl-lookup") {
  let tries = 0;
  let lastHeight = 0;
  const checked = new WeakSet();

  function findCrumb() {
    return [...document.querySelectorAll("a")].find(
      (a) => a.textContent.trim() === "Catalog" && /catalog/i.test(a.href)
    );
  }

  function hideOverlays(crumb) {
    for (const el of document.body.querySelectorAll("*")) {
      if (checked.has(el)) continue;
      checked.add(el);
      const pos = getComputedStyle(el).position;
      if (pos !== "fixed" && pos !== "sticky") continue;
      if (crumb && el.contains(crumb)) continue; // never hide the content itself
      el.style.setProperty("display", "none", "important");
    }
  }

  // Bottom edge (document coordinates) of the four summary boxes:
  // Sales New/Used and For Sale New/Used. They are the first four
  // "Max Price:" labels on the page; the monthly tables come after.
  function summaryBottom() {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const bottoms = [];
    let n;
    while ((n = walker.nextNode()) && bottoms.length < 4) {
      if (/Max Price:/.test(n.textContent)) {
        const r = document.createRange();
        r.selectNode(n);
        const rect = r.getBoundingClientRect();
        if (rect.height > 0) bottoms.push(rect.bottom + window.scrollY);
      }
    }
    return bottoms.length === 4 ? Math.max(...bottoms) : null;
  }

  function attempt() {
    tries += 1;
    const crumb = findCrumb();
    hideOverlays(crumb);
    const bottom = summaryBottom();
    if (!crumb || !bottom) return;

    const top = crumb.getBoundingClientRect().top + window.scrollY - 6;
    if (Math.abs(window.scrollY - top) > 3) window.scrollTo(0, Math.max(0, top));

    const height = Math.ceil(bottom - top + 12);
    if (Math.abs(height - lastHeight) > 2) {
      lastHeight = height;
      window.parent.postMessage({ type: "bl-size", height }, "*");
    }
  }

  // Keep going for ~24s: images load, the price guide arrives late, and
  // the cookie banner can show up after the page itself.
  const timer = setInterval(() => {
    attempt();
    if (tries >= 60) clearInterval(timer);
  }, 400);
}
