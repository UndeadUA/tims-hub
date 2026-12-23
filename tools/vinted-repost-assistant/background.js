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

// Hands the listings from hub-sync.js to Tim's Hub. The login cookie of the
// hub's website goes along because the extension has host permission for it.
const HUB = "https://brickscan.duckdns.org";

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type !== "SEND_TO_HUB") return false;

  fetch(HUB + "/hub/api/vinted", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: msg.items, closed: msg.closed, complete: msg.complete }),
  })
    .then((res) => {
      if (res.ok) return `${msg.items.length} listings sent${msg.complete ? "" : ", scroll on for the rest"}.`;
      if (res.status === 401) return `not logged in. Open ${HUB} in this Chrome and log in.`;
      return `sending failed, the hub answered ${res.status}.`;
    })
    .catch(() => "sending failed, the hub isn't answering.")
    .then((text) => chrome.storage.local.set({ hubSync: { text, at: Date.now() } }));
  return false;
});
