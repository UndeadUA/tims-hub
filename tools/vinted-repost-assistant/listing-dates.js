// Runs inside Vinted's own page, before Vinted's scripts.
//
// Vinted's profile page loads your listings with a request to
// /api/v2/wardrobe/<you>/items. The answer holds the upload time of every
// photo, but the page never shows it. This passes those dates on to
// highlight.js and hub-sync.js as the page receives them. It sends no request of its own.
(() => {
  const WARDROBE = /\/api\/v2\/wardrobe\/\d+\/items/;

  function share(data) {
    if (!data || !Array.isArray(data.items)) return;
    const items = data.items
      .filter((i) => i && i.can_edit) // only your own listings
      .map((i) => ({
        id: String(i.id),
        title: String(i.title || ""),
        cents: Math.round(Number(i.price && i.price.amount) * 100) || 0,
        likes: Number(i.favourite_count) || 0,
        views: Number(i.view_count) || 0,
        live: !(i.is_draft || i.is_closed || i.is_hidden || i.is_reserved || i.is_processing),
        // The first photo upload is the closest thing to a listing date here.
        // Checked against "Uploaded 8 weeks ago" on an item page, December 2026.
        uploaded: Math.min(
          ...(i.photos || []).map((p) => p.high_resolution && p.high_resolution.timestamp).filter((t) => t > 0)
        ),
      }));
    const { current_page: page, total_pages: pages } = data.pagination || {};
    // Sold ones only by number, so the hub can tell "sold" from "reposted".
    const closed = data.items.filter((i) => i && !i.can_edit).map((i) => String(i.id));
    window.postMessage({ type: "vra-listing-dates", items, closed, page, pages }, location.origin);
  }

  // Vinted uses XMLHttpRequest for this today. fetch is covered in case that changes.
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    if (WARDROBE.test(String(url))) {
      this.addEventListener("load", () => {
        try {
          share(typeof this.response === "string" ? JSON.parse(this.response) : this.response);
        } catch (e) {}
      });
    }
    return open.apply(this, arguments);
  };

  const originalFetch = window.fetch;
  window.fetch = function (input) {
    const answer = originalFetch.apply(this, arguments);
    if (WARDROBE.test(String((input && input.url) || input))) {
      answer.then((r) => r.clone().json()).then(share).catch(() => {});
    }
    return answer;
  };
})();
