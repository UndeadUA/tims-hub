# Vinted Repost Assistant

A click-triggered helper for reposting your own Vinted listings, either one at a time or as a batch. Nothing runs unattended in the background — a batch still requires you to click Publish on each item before it moves to the next.

## Old listings are outlined (v0.8)

On your own profile, every listing that is live and has been up for 30 days or more gets a teal outline and a "Repost · 59 days" label. Drafts, sold, hidden and reserved items are left alone.

The age comes from the photo upload times in the data Vinted's profile page loads anyway, so the extension sends no extra requests for it. If you swap all photos of a listing, its count starts again. The limit is `REPOST_AFTER_DAYS` in `highlight.js`.

## Your hub knows the dates (v0.9)

When you open your own profile, the extension sends what the page just loaded (title, price, upload time, likes, views, and whether it's live) to Tim's Hub. The hub's Repost tab uses that to say when the next repost is due, and to notify you. Scroll to the last listing so it gets all of them. It asks Vinted for nothing extra.

It uses your login on the hub's website in the same Chrome, so log in there once. The extension's popup shows if the last sending worked. The address is `HUB` in `background.js` and in `manifest.json`.

## What's confirmed working (v0.7)

The selectors for title, description, price, photos, brand, size, condition, and color are now based on real `data-testid` attributes checked against a live, logged-in Vinted session — not guessed from markdown-extracted text. Several real bugs got found and fixed this way:

- **Photos:** Vinted's SEO metadata (JSON-LD) only ever lists one photo per listing regardless of how many it actually has. The scraper was reading from there. It now reads the actual gallery images instead, and the photo input is confirmed to genuinely support multiple files in one assignment, so all of them attach in a single step.
- **Brand/size/condition/color:** each attribute row has two elements sharing the exact same CSS class — one for the label, one for the value — and the scraper was grabbing the first (the label) instead of the second (the value). Brand doesn't use that pattern at all — it's a link to the brand's own page with schema.org markup, handled separately now.
- **Duplicate listings:** a failed or skipped deletion used to leave the scraped draft data sitting in storage indefinitely, silently prefilling whatever sell page got opened next. Fixed by verifying deletion actually happened (Vinted navigating away from the item's own page, not just a dialog closing) before ever proceeding to prefill, and clearing the saved draft on every failure path.
- **Deletion silently not happening:** the delete confirmation modal's real button and the *original* page's Delete button (which stays in the DOM, hidden behind the modal, once it opens) both matched the text search used to find "the confirm button," and the original one was getting matched first, doing nothing when re-clicked. Fixed with the real testid, and verified against an actual successful deletion.
- **Dropdown auto-fill never actually working, the real reason:** brand/size/condition/color fields don't exist in the DOM at all until a category is picked — the sell form reveals them progressively. Since category isn't auto-filled (next point), the fill now happens in two phases: text and photos once, then it keeps checking for the dropdown fields and fills them in the moment they appear after you pick a category yourself, instead of trying once on page load (when they don't exist yet) and giving up. A small banner tells you this is what's happening while it waits.
- **Wrong interaction pattern per field:** there turn out to be three genuinely different UI patterns, confirmed live — condition/color show their options immediately as `role="radio"`/`role="checkbox"` elements; brand requires typing into a search box before anything renders (same as category); size isn't `role="radio"` at all, it's a grid of cells with a completely different testid pattern. The old code assumed one pattern for all of them, which is why size in particular never worked no matter what.

**Category is still not auto-filled.** There's no reliable field on an item's own page that gives its exact leaf category — Vinted's item pages don't expose a breadcrumb or category field anywhere I could find. Guessing wrong risks a genuinely miscategorized real listing, which seemed worse than the convenience. It'll always show up for manual pick, and everything else now waits for you to do that before filling in.

## Install (unpacked, Chrome/Edge)

1. Unzip this folder somewhere permanent — Chrome loads the extension from this location, don't delete it after installing.
2. Go to `chrome://extensions`, turn on **Developer mode**.
3. Click **Load unpacked**, select this folder.

## The risk, stated plainly

Vinted's terms of service prohibit external automation tools, and specifically call out using them to promote items — reposting falls under that. Since July 2026, Vinted has also been actively restricting accounts it flags for automated-looking repost patterns. Separately: Vinted also rate-limits plain page requests fired in quick succession — a burst of programmatic page fetches with no delay between them got a test session blocked outright ("access to this site is blocked for this computer, due to too many requests"). That's a different, more immediate mechanism than the ban-pattern detection, and it's a good reminder that pacing matters even outside the repost flow itself — don't script anything that hits Vinted repeatedly without a gap.

This runs as a genuine content script in your real logged-in Chrome session rather than through Playwright, so it doesn't carry the automation fingerprints (`navigator.webdriver`, CDP artifacts) that a driver-controlled browser does, and every item still needs your Publish click — but neither of those makes it compliant with the ToS, and neither guarantees Vinted won't flag it anyway. Spacing a handful out over a day is a different risk profile than running your whole closet through in one sitting.
