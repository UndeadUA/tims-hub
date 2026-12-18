// Fetches images on behalf of the content script.
//
// A content script's fetch() runs in the page's own origin and is bound by
// the same CORS rules as any page script. An extension context that holds
// host_permissions for a domain can fetch cross-origin from that domain
// even without CORS headers in the response, so image downloads are
// routed through here rather than done directly in content.js.

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type !== "FETCH_IMAGE_AS_DATA_URL") return false;

  fetch(msg.url)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.blob();
    })
    .then((blob) => {
      const reader = new FileReader();
      reader.onloadend = () =>
        sendResponse({ ok: true, dataUrl: reader.result, mime: blob.type });
      reader.onerror = () => sendResponse({ ok: false, error: "FileReader failed" });
      reader.readAsDataURL(blob);
    })
    .catch((err) => sendResponse({ ok: false, error: String(err) }));

  return true; // keep the message channel open for the async sendResponse
});
