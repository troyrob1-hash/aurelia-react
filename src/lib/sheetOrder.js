/**
 * Per-sheet ORDER MODE — a setting, not an action.
 *
 * Every category sheet, and the flat "All items" list, is either:
 *   'az'     — always shown sorted by name (byName: case-insensitive, the same
 *              comparator the screen has always used for un-arranged items).
 *              Saved positions are IGNORED, never deleted, so a renamed or
 *              newly added item falls into place by itself.
 *   'custom' — saved positions (byShelfOn / byShelf), new items at the end.
 *              Exactly the behavior before modes existed.
 *
 * Stored per location at tenants/{org}/inventory/{loc}/settings/sheetOrder as
 * { modes: { [sheetKey]: 'az' | 'custom' } }, so it applies to every counter at
 * that location (not a per-user view preference). The flat list's key is
 * FLAT_SHEET_KEY.
 *
 * MIGRATION: a missing mode means 'custom'. Every sheet that existed before
 * modes keeps exactly the order it had — no position is rewritten, no doc is
 * written. Only explicit actions write a mode (the Edit sheet toggle, Manage
 * categories creating a sheet → 'az', a Replace upload, Copy from another site).
 *
 * Switching is lossless both ways: 'custom' → 'az' writes only the mode, and
 * 'az' → 'custom' shows the saved positions again exactly (an item added while
 * in A to Z still got its end position, so it sits at the end). On an A to Z
 * sheet nothing can reorder by hand — Arrange disables drag and position boxes
 * there — so saved positions only ever change through a real arrange on a
 * Custom sheet (or an item-list upload/copy, which say so).
 *
 * Every consumer that orders items goes through sheetComparator /
 * flatComparator / orphanComparator: the counting table, the Edit sheet list,
 * the printed count sheets, the Excel export (and so Key items, which is a
 * filter over those same sheets).
 */
import { byName, byShelf, byShelfOn } from '@/lib/countSheets'
import { sheetCategoryKeys } from '@/lib/buckets'

export const ORDER_AZ = 'az'
export const ORDER_CUSTOM = 'custom'
/** The flat "All items" list's key in the modes map (same key as its group). */
export const FLAT_SHEET_KEY = '__flat__'

/** A stored modes map → a clean { [key]: 'az' | 'custom' } (anything else dropped). */
export function normalizeSheetModes(raw) {
  const out = {}
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  for (const [k, v] of Object.entries(src)) if (v === ORDER_AZ || v === ORDER_CUSTOM) out[k] = v
  return out
}

/** The mode of one sheet: 'az' only when explicitly set; missing → 'custom'. */
export function sheetOrderMode(modes, sheetKey) {
  return modes?.[sheetKey] === ORDER_AZ ? ORDER_AZ : ORDER_CUSTOM
}

export const isAZ = (modes, sheetKey) => sheetOrderMode(modes, sheetKey) === ORDER_AZ

/** Order within category sheet `sheetKey`. */
export function sheetComparator(modes, sheetKey) {
  return isAZ(modes, sheetKey) ? byName : byShelfOn(sheetKey)
}

/** Order of the flat "All items" list. */
export function flatComparator(modes) {
  return isAZ(modes, FLAT_SHEET_KEY) ? byName : byShelf('flatShelfOrder')
}

/** Order of the printed "Not in any category" sheet — follows the flat list's mode. */
export function orphanComparator(modes) {
  return isAZ(modes, FLAT_SHEET_KEY) ? byName : byShelf('catShelfOrder')
}

/** The Firestore merge write for one sheet's mode. */
export function sheetModeWrite(sheetKey, mode) {
  return { modes: { [sheetKey]: mode === ORDER_AZ ? ORDER_AZ : ORDER_CUSTOM } }
}

// ── Item-list export / import ("Order" column on the Sheets tab) ─────────────

export const ORDER_LABEL = { [ORDER_AZ]: 'A to Z', [ORDER_CUSTOM]: 'Custom' }

/** A file's Order cell → 'az' | 'custom' | null (blank / unrecognized). */
export function parseOrderCell(v) {
  const s = String(v ?? '').trim().toLowerCase().replace(/[\s–-]+/g, '')
  if (s === 'atoz' || s === 'az' || s === 'alphabetical') return ORDER_AZ
  if (s === 'custom') return ORDER_CUSTOM
  return null
}

/**
 * A "Replace everything" upload rebuilds the whole catalog — every sheet's
 * positions and the flat list's come from the file — so every sheet becomes
 * 'custom' (file order shows), EXCEPT a sheet the file itself marks A to Z
 * (an Aurelia export's Order column: the round trip keeps the mode).
 *
 * @param currentModes  the location's modes now
 * @param fileModes     modes from the file's Sheets tab, or null
 * @returns {{ modes, switched }}
 *   modes    — the complete map to store (overwrite, not merge)
 *   switched — keys that are A to Z now and will show file order after
 */
export function planReplaceSheetModes(currentModes, fileModes) {
  const modes = {}
  for (const [k, v] of Object.entries(normalizeSheetModes(fileModes))) if (v === ORDER_AZ && k !== FLAT_SHEET_KEY) modes[k] = ORDER_AZ
  const switched = Object.keys(normalizeSheetModes(currentModes)).filter(k => isAZ(currentModes, k) && !isAZ(modes, k))
  return { modes, switched }
}

/**
 * The A to Z sheets a MERGE upload touched (an added item lands on them, or a
 * matched item's category moved onto them) — the summary says file order
 * isn't shown there. Merge never changes a mode.
 *
 * @param sheetKeysTouched  category keys of the sheets the merged items are on
 * @param addedAny          true when the merge added items (they get flat positions too)
 */
export function mergeTouchedAZSheets(modes, sheetKeysTouched, addedAny) {
  const keys = [...new Set((sheetKeysTouched || []).filter(k => isAZ(modes, k)))]
  if (addedAny && isAZ(modes, FLAT_SHEET_KEY)) keys.push(FLAT_SHEET_KEY)
  return keys
}

/** Human label for a sheet key (the flat list included). */
export function sheetLabel(key, categories) {
  if (key === FLAT_SHEET_KEY) return 'All items'
  return (categories || []).find(c => c.key === key)?.label || key
}

/**
 * The on-screen groups — shared by the counting table (filtered items, which is
 * also how Key items / Section / Zone views are built) and Edit sheet's
 * ArrangeList (unfiltered items), so their order can never drift. Grouped view:
 * one group per category sheet (a split item appears on each of its sheets),
 * each in its own order mode. Flat view: one FLAT_SHEET_KEY group.
 * Each group carries `orderMode` for the Edit sheet toggle.
 */
export function shelfGroups(list, categories, viewMode, activeCat, modes) {
  if (viewMode === 'flat') {
    const sorted = [...list].sort(flatComparator(modes))
    if (sorted.length === 0) return []
    return [{ key: FLAT_SHEET_KEY, label: null, isFlat: true, color: '#0f172a', bg: '#f8fafc', orderMode: sheetOrderMode(modes, FLAT_SHEET_KEY), items: sorted }]
  }
  const cats = activeCat === 'all' ? categories : categories.filter(c => c.key === activeCat)
  // Within-group order: the sheet's ORDER MODE (sheetOrder.js). A to Z → by
  // name; Custom → each item's position ON THIS SHEET (byShelfOn — a split
  // item's own per-sheet entry, else catShelfOrder; null → bottom A-Z).
  return cats.map(cat => ({
    ...cat,
    orderMode: sheetOrderMode(modes, cat.key),
    items: list
      .filter(i => sheetCategoryKeys(i).includes(cat.key))   // split items appear on each sheet
      .sort(sheetComparator(modes, cat.key)),
  })).filter(g => g.items.length > 0)
}
