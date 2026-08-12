# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A Chrome Extension (Manifest V3) that scrapes X (Twitter) "Following", "Followers", and List-member pages while the user browses them, and stores collected accounts in `chrome.storage.local` for browsing/exporting in an in-extension viewer tab. No backend, no build step, no bundler, no package.json — plain HTML/CSS/JS loaded directly by Chrome.

## Development workflow

There is no build/lint/test tooling in this repo. To develop and test changes:

1. Open `chrome://extensions`, enable Developer Mode, and "Load unpacked" pointing at this directory (or click the reload icon on the extension after edits).
2. Content script changes require reloading the extension **and** refreshing the x.com/twitter.com tab.
3. Background service worker changes require reloading the extension from `chrome://extensions`.
4. `popup.js`/`viewer.js` changes just require closing and reopening the popup/viewer tab.
5. Debug the content script via the target page's DevTools console — it logs extraction diagnostics prefixed `[XAM]`. Debug the service worker via the "service worker" link on the extension's card in `chrome://extensions`.

There are no automated tests. Verify changes manually by visiting `x.com/<user>/following`, `x.com/<user>/followers`, and an `x.com/i/lists/<id>` page with the member popup open.

## Architecture

Four independent entry points declared in `manifest.json`, sharing no modules (no imports/exports anywhere — each file is a self-contained IIFE or top-level script):

- **`content.js`** — injected into `x.com`/`twitter.com`. This is where almost all the logic lives. It:
  - Detects page context from the URL path alone (`getPathContextType`): `following`, `followers`, or `list` (`/i/lists/:id`). List name is read from the page heading DOM.
  - Extracts accounts from `[data-testid="cellInnerDiv"]` elements using only stable `data-testid`/attribute-based selectors — deliberately avoids X's hashed CSS class names, which change on redeploy (see comments in the file for why each selector was chosen this way).
  - For list pages specifically, only extracts from inside the "Add to List" member modal (`div[aria-labelledby="modal-header"]`), never the list's tweet timeline, to avoid misattributing repost authors as list members.
  - Buffers writes: extracted accounts go into an in-memory `accountsCache`, keyed by `@handle`; writes to `chrome.storage.local` are debounced 1s via `scheduleSave`/`flushSave`.
  - Handles SPA navigation by monkey-patching `history.pushState`/`replaceState` (X never does full page loads), with a 1.5s polling fallback and a path-based re-check inside `extractMembers` to avoid race conditions when switching between Following/Followers tabs.
  - Extraction only ever runs while auto-scroll is active — there is no passive/manual-scroll scanning; the auto-scroll `setInterval` loop and its `MutationObserver` callback (gated on the auto-scroll timer) are the sole triggers for `extractMembers`.
  - Renders a floating shadow-DOM control panel (auto-scroll toggle, stats, "open viewer" button) directly into the page, isolated via `attachShadow`.
  - Reconciles concurrent writes from other tabs via `chrome.storage.onChanged`, merging incoming data with any not-yet-flushed local (`dirtyUids`) changes so a slow tab doesn't clobber a fast one.
  - Data model per account: `{ uid, username, icon, following?, followers?, "<listName>"?: true, updatedAt }` — list membership is stored as a dynamically-named boolean key equal to the list's display name (collisions between same-named lists are possible and accepted).

- **`background.js`** — MV3 service worker. Keeps the toolbar badge in sync with the total account count and handles `OPEN_VIEWER` messages by opening `viewer.html` in a new tab. Also seeds `chrome.storage.local.accounts = {}` on install.

- **`popup.js`** + `popup.html` — the toolbar popup. Shows aggregate stats and an "open viewer" button. Collection is not globally toggleable here; it only runs per-tab while auto-scroll is active via the `content.js` panel.

- **`viewer.js`** + `viewer.html` — the full-page account browser (opened in its own tab, not a popup, since it needs real estate for a big table). Renders a dynamic table: fixed columns (icon, uid, username, following, followers) plus one column per distinct list name found in the data (`computeDynamicColumns`), with drag-to-reorder for list columns persisted to `chrome.storage.local.columnOrder`. Supports search/filter, JSON export (array of account objects) and JSON import (merges by `uid`, OR-ing boolean flags so re-importing never loses membership), and bulk delete by category (all data, or just following/followers/a specific list — removing an account entirely once it has no remaining category flags).

- **`styles.css`** — shared by `popup.html` and `viewer.html` (the content-script panel uses its own inline `PANEL_CSS` inside the shadow root instead, to stay isolated from page styles).

## Key invariants to preserve when editing

- Never select elements by X's hashed/generated CSS class names — only `data-testid`, `role`, `aria-*`, and href-pattern-based selectors, since class names change across X deployments (this has already burned a previous version of this script, per in-code comments).
- List membership extraction must stay scoped to the member modal (`MODAL_SELECTOR`); broadening the scope to the list page body will start pulling in tweet authors/reposters as false list members.
- `chrome.storage.local` is the single source of truth shared across the content script, popup, and viewer — all three listen for `chrome.storage.onChanged` and must keep merge logic conflict-safe (don't blindly overwrite with stale in-memory state).
