// ============================================================
// SELECTORS
// ============================================================
// testId values below were confirmed against a live, logged-in Vinted
// session (checked on vinted.de in September 2026) — they're the primary
// strategy everywhere they exist. Text-based matching is kept as a
// fallback for whatever wasn't confirmed, and because Vinted could
// change these testids in a future deploy. If something stops matching,
// open DevTools (F12), inspect the element, and update the entry below.

const VINTED_CONFIG = {
  // Shown only to the item's owner — used to detect "this is your own listing"
  editButtonTestId: "item-edit-button",
  deleteButtonTestId: "item-delete-button",
  // Confirmed live: the modal's own confirm button, distinct from the
  // page's original Delete button (which stays in the DOM, hidden behind
  // the modal, and was previously being matched by mistake via text
  // search — clicking it again does nothing, which is why deletes were
  // silently failing).
  confirmDeleteButtonTestId: "item-delete-confirmation-button",
  editButtonText: ["Bearbeiten", "Edit", "Modifier", "Editar", "Modifica"],
  deleteButtonText: ["Löschen", "Delete", "Supprimer", "Eliminar", "Elimina"],
  confirmDeleteButtonText: ["Löschen", "Delete", "Ja, löschen", "Yes, delete", "Confirmer"],

  // The nav link/button that opens the "sell an item" flow from any page
  sellNavText: ["Verkaufen", "Artikel verkaufen", "Sell", "Sell now", "Vendre"],

  // Sell / edit-listing form — testids confirmed live on /items/new
  titleInputTestId: "title--input",
  descriptionInputTestId: "description--input",
  priceInputTestId: "price-input--input",
  photoInputTestId: "add-photos-input",
  publishButtonTestId: "upload-form-save-button",
  uploadButtonText: ["Hochladen", "Upload", "Veröffentlichen", "Publish", "Publier"],
  titleInputSelector: 'input[name="title"], input[id*="title" i]',
  descriptionInputSelector: 'textarea[name="description"], textarea[id*="description" i]',
  priceInputSelector: 'input[name="price"], input[id*="price" i]',
  photoInputSelector: 'input[type="file"]',

  // Item view page attribute rows — testids confirmed for size/condition
  // ("status")/color. Each row has TWO elements sharing the same value
  // class (label first, then value) — confirmed live — so the value is
  // whichever comes LAST, not the first match.
  specFields: {
    size: { testId: "item-attributes-size", labels: ["Größe", "Size", "Taille"] },
    condition: { testId: "item-attributes-status", labels: ["Zustand", "Condition", "État"] },
    color: { testId: "item-attributes-color", labels: ["Farbe", "Color", "Couleur"] },
    material: { testId: "item-attributes-material", labels: ["Material", "Matière"] },
  },
  // The value is nested in a child element with this class, sitting next
  // to the label text inside the same row — confirmed live. Take the
  // LAST match within a row's container, not the first (that's the label).
  specValueSelector: ".details-list__item-value",

  // Brand doesn't follow the specField pattern above — it's rendered as a
  // schema.org-tagged link to the brand's own page, confirmed live, not a
  // details-list row at all.
  brandLinkSelector: 'a[href^="/brand/"] [itemprop="name"]',
  brandMenuButtonTestId: "item-attributes-brand-menu-button",

  // Photo gallery on the item view page — confirmed live. Vinted's SEO
  // JSON-LD only lists ONE photo regardless of how many the listing
  // actually has, so these testid'd gallery images are the real source,
  // not the JSON-LD "image" field.
  itemPhotoSelector: '[data-testid^="item-photo-"][data-testid$="--img"]',

  // Your own wardrobe/listings grid: detected as "many item links on a page
  // that also shows an edit/delete control somewhere" — a heuristic, not a
  // guarantee. Double-check you're on your own listings before selecting
  // items in bulk.
  wardrobeItemLinkMinimum: 4,
  // "Sell now" also points into /items/, so it is left out.
  itemLinkSelector: 'a[href*="/items/"]:not([href*="/items/new"])',

  // Custom fields on the sell form. Confirmed live that these only exist
  // in the DOM once a category has been chosen — the form reveals them
  // progressively. Three genuinely different interaction patterns exist,
  // confirmed live for each:
  //   "list"   — click trigger, options appear immediately as
  //              [role="radio"]/[role="checkbox"] (condition, color)
  //   "search" — click trigger, a text input appears inside the opened
  //              panel and must be typed into before any options render
  //              as li.web_ui__Item__item rows (brand). Category uses the
  //              same pattern but isn't auto-filled — there's no reliable
  //              way to know the right leaf category from a scraped page,
  //              picking blind risks a wrong category on a real listing.
  //   "grid"   — click trigger, options are NOT role="radio" at all, they're
  //              [data-testid*="-grid-option-"] cells (size). This is why
  //              size never worked before — it was being searched for
  //              among role="radio" elements that don't exist for it.
  dropdownFields: {
    brand: { testId: "brand-select-dropdown-input", pattern: "search", triggerText: ["Marke", "Brand", "Marque"] },
    size: { testId: "category-size-single-grid-input", pattern: "grid", triggerText: ["Größe", "Size", "Taille"] },
    condition: { testId: "category-condition-single-list-input", pattern: "list", triggerText: ["Zustand", "Condition", "État"] },
    color: { testId: "color-select-dropdown-input", pattern: "list", triggerText: ["Farbe", "Color", "Couleur"] },
  },
  // A field that only exists once category is chosen — used as the
  // signal for "has category been picked yet" before attempting the rest.
  categoryGateFieldTestId: "category-size-single-grid-input",
  categorySearchInputSelector: '[data-testid$="-dropdown-content"] input, [data-testid$="-modal"] input',
  // Confirmed live: list/search patterns render options as [role="radio"]
  // (single-select) or [role="checkbox"] (multi-select, e.g. color allows
  // more than one). [role="option"] kept as a fallback.
  dropdownOptionSelector: '[role="radio"], [role="checkbox"], [role="option"]',
  dropdownGridOptionSelector: '[data-testid*="-grid-option-"]',

  // How long saved draft data is trusted for. If a category never gets
  // picked (draft abandoned, tab closed, etc.) this stops it from sitting
  // around indefinitely waiting to prefill some unrelated later listing —
  // the same landmine problem that caused a duplicate once already.
  pendingRepostMaxAgeMs: 30 * 60 * 1000,
};
