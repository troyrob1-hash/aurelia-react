/**
 * Per-sheet ORDER MODE (sheetOrder.js) — a setting, not an action.
 *
 * A to Z: the sheet always lists by name (byName), so a renamed or newly added
 * item falls into place; saved positions are ignored but never deleted.
 * Custom: saved positions, new items at the end — exactly the old behavior.
 * Missing mode = Custom, so every existing location is unchanged after deploy.
 *
 * Every consumer that orders items is driven here through the code it ships:
 * the counting table / Edit sheet / Key items (shelfGroups), the printed count
 * sheets (buildCountSheets), and the Excel export (exportItemsInSheetOrder +
 * the Sheets tab's Order column, read back by readCatalogWorkbook).
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import * as XLSX from 'xlsx'
import {
  shelfGroups, sheetComparator, flatComparator, sheetOrderMode, normalizeSheetModes, sheetModeWrite,
  planReplaceSheetModes, mergeTouchedAZSheets, parseOrderCell, FLAT_SHEET_KEY, ORDER_AZ, ORDER_CUSTOM,
} from '../src/lib/sheetOrder'
import { byShelf, byShelfOn, buildCountSheets, UNCATEGORIZED_SHEET_KEY, sheetPosition } from '../src/lib/countSheets'
import { exportItemsInSheetOrder, sheetListRows, buildExportWorkbook, buildExportCsv } from '../src/lib/inventoryExport'
import { readCatalogWorkbook } from '../src/lib/catalogFile'
import { catalogLossWarningText, runCatalogReplace } from '../src/lib/catalogImport'
import { planCatalogCopy, catalogsMatch } from '../src/lib/catalogCopy'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const code = p => readFileSync(resolve(ROOT, p), 'utf8')

const CATS = [{ key: 'bev', label: 'Beverages' }, { key: 'snk', label: 'Snacks' }]
const one = (id, name, cat, pos, flat, extra = {}) =>
  ({ id, name, _cat: cat, countCategories: [], catShelfOrder: pos, flatShelfOrder: flat, sheetShelfOrder: {}, isKey: false, ...extra })
// Custom order is deliberately NOT alphabetical.
const ITEMS = [
  one('z', 'Zebra Cola', 'bev', 1, 1, { isKey: true }),
  one('a', 'apple fizz', 'bev', 2, 4),
  one('m', 'Mango Soda', 'bev', 3, 2, { isKey: true }),
  one('p', 'Pretzels', 'snk', 1, 3),
  one('c', 'Cashews', 'snk', 2, 5),
  // split: home bev; on snk it has its own place (first)
  { ...one('w', 'Watermelon Fizz', 'bev', 4, 6), countCategories: ['bev', 'snk'], sheetShelfOrder: { snk: 0 } },
  one('o', 'Orphan Item', 'gone', 1, 7),   // home sheet no longer exists → "Not in any category"
]
const names = list => list.map(i => i.name)
const group = (groups, key) => groups.find(g => g.key === key)
const AZ = (...keys) => Object.fromEntries(keys.map(k => [k, ORDER_AZ]))

describe('mode rule and migration', () => {
  it('missing / unknown mode = Custom; only an explicit "az" is A to Z', () => {
    for (const m of [undefined, null, {}, { bev: 'custom' }, { bev: 'AZ' }, { bev: true }]) expect(sheetOrderMode(m, 'bev')).toBe(ORDER_CUSTOM)
    expect(sheetOrderMode({ bev: 'az' }, 'bev')).toBe(ORDER_AZ)
    expect(normalizeSheetModes({ bev: 'az', snk: 'custom', x: 'nope', y: 1 })).toEqual({ bev: 'az', snk: 'custom' })
    expect(normalizeSheetModes(undefined)).toEqual({})
  })

  it('existing locations are unchanged after deploy: no modes → every consumer orders exactly as before', () => {
    for (const modes of [undefined, {}]) {
      // counting table / Edit sheet
      const g = shelfGroups(ITEMS, CATS, 'grouped', 'all', modes)
      for (const c of CATS) {
        expect(names(group(g, c.key).items)).toEqual(names(ITEMS.filter(i => (i.countCategories.length >= 2 ? i.countCategories : [i._cat]).includes(c.key)).sort(byShelfOn(c.key))))
      }
      expect(names(shelfGroups(ITEMS, CATS, 'flat', 'all', modes)[0].items)).toEqual(names([...ITEMS].sort(byShelf('flatShelfOrder'))))
      // printed sheets — identical to the pre-mode call
      expect(buildCountSheets(ITEMS, CATS, { modes })).toEqual(buildCountSheets(ITEMS, CATS))
      // export
      expect(names(exportItemsInSheetOrder(ITEMS, CATS, modes))).toEqual(names(exportItemsInSheetOrder(ITEMS, CATS)))
    }
    expect(names(exportItemsInSheetOrder(ITEMS, CATS))).toEqual(['Zebra Cola', 'apple fizz', 'Mango Soda', 'Watermelon Fizz', 'Pretzels', 'Cashews', 'Orphan Item'])
  })
})

describe('mode drives order in every consumer', () => {
  const modes = AZ('bev', FLAT_SHEET_KEY)

  it('counting table + Edit sheet list (shelfGroups): A to Z sheet by name, Custom sheet by position', () => {
    const g = shelfGroups(ITEMS, CATS, 'grouped', 'all', modes)
    expect(names(group(g, 'bev').items)).toEqual(['apple fizz', 'Mango Soda', 'Watermelon Fizz', 'Zebra Cola'])
    expect(group(g, 'bev').orderMode).toBe(ORDER_AZ)
    expect(names(group(g, 'snk').items)).toEqual(['Watermelon Fizz', 'Pretzels', 'Cashews'])   // Custom
    expect(group(g, 'snk').orderMode).toBe(ORDER_CUSTOM)
  })

  it('flat "All items" list follows its own mode', () => {
    expect(names(shelfGroups(ITEMS, CATS, 'flat', 'all', modes)[0].items))
      .toEqual(['apple fizz', 'Cashews', 'Mango Soda', 'Orphan Item', 'Pretzels', 'Watermelon Fizz', 'Zebra Cola'])
    expect(names(shelfGroups(ITEMS, CATS, 'flat', 'all', AZ('bev'))[0].items))
      .toEqual(['Zebra Cola', 'Mango Soda', 'Pretzels', 'apple fizz', 'Cashews', 'Watermelon Fizz', 'Orphan Item'])
  })

  it('Key items (the same groups over the key-item filter) follow each sheet\'s mode', () => {
    const keyOnly = ITEMS.filter(i => i.isKey)
    expect(names(group(shelfGroups(keyOnly, CATS, 'grouped', 'all', {}), 'bev').items)).toEqual(['Zebra Cola', 'Mango Soda'])
    expect(names(group(shelfGroups(keyOnly, CATS, 'grouped', 'all', modes), 'bev').items)).toEqual(['Mango Soda', 'Zebra Cola'])
  })

  it('printed count sheets: each sheet in its mode; "Not in any category" follows the flat mode', () => {
    const sheets = buildCountSheets(ITEMS, CATS, { modes })
    const rows = key => sheets.find(s => s.key === key).rows.map(r => r.name)
    expect(rows('bev')).toEqual(['apple fizz', 'Mango Soda', 'Watermelon Fizz', 'Zebra Cola'])
    expect(rows('snk')).toEqual(['Watermelon Fizz', 'Pretzels', 'Cashews'])
    const orphans = [one('o2', 'Beta', 'gone', 1, 1), one('o1', 'Alpha', 'gone', 2, 2)]
    const orph = m => buildCountSheets(orphans, CATS, { modes: m }).find(s => s.key === UNCATEGORIZED_SHEET_KEY).rows.map(r => r.name)
    expect(orph({})).toEqual(['Beta', 'Alpha'])
    expect(orph(AZ(FLAT_SHEET_KEY))).toEqual(['Alpha', 'Beta'])
    // single-sheet print (the per-sheet print button) too
    expect(buildCountSheets(ITEMS, CATS, { only: 'bev', modes })[0].rows.map(r => r.name)).toEqual(rows('bev'))
  })

  it('Excel export: rows in each sheet\'s mode, Position columns keep the SAVED positions, Order column states the mode', () => {
    expect(names(exportItemsInSheetOrder(ITEMS, CATS, modes)))
      .toEqual(['apple fizz', 'Mango Soda', 'Watermelon Fizz', 'Zebra Cola', 'Pretzels', 'Cashews', 'Orphan Item'])
    expect(sheetListRows(CATS, modes).map(r => [r.Key, r.Order])).toEqual([['bev', 'A to Z'], ['snk', 'Custom']])
    expect(sheetListRows(CATS).map(r => r.Order)).toEqual(['Custom', 'Custom'])
  })
})

describe('rename and add land in A to Z order', () => {
  it('a renamed item moves to its new name\'s place on an A to Z sheet (positions untouched), stays put on Custom', () => {
    const renamed = ITEMS.map(i => (i.id === 'z' ? { ...i, name: 'Banana Cola' } : i))
    expect(names(group(shelfGroups(renamed, CATS, 'grouped', 'all', AZ('bev')), 'bev').items))
      .toEqual(['apple fizz', 'Banana Cola', 'Mango Soda', 'Watermelon Fizz'])
    expect(names(group(shelfGroups(renamed, CATS, 'grouped', 'all', {}), 'bev').items)[0]).toBe('Banana Cola')   // Custom: its old place (1)
  })

  it('a newly added item (end position, as hand-add writes it) shows in name order on A to Z, at the end on Custom', () => {
    const added = [...ITEMS, one('b', 'Berry Splash', 'bev', 5, 8)]
    expect(names(group(shelfGroups(added, CATS, 'grouped', 'all', AZ('bev')), 'bev').items))
      .toEqual(['apple fizz', 'Berry Splash', 'Mango Soda', 'Watermelon Fizz', 'Zebra Cola'])
    expect(names(group(shelfGroups(added, CATS, 'grouped', 'all', {}), 'bev').items).at(-1)).toBe('Berry Splash')
  })
})

describe('switching is lossless', () => {
  it('Custom → A to Z writes ONLY the mode; A to Z → Custom restores the exact custom order', () => {
    expect(sheetModeWrite('bev', 'az')).toEqual({ modes: { bev: 'az' } })
    expect(sheetModeWrite('bev', 'custom')).toEqual({ modes: { bev: 'custom' } })
    const custom = names(group(shelfGroups(ITEMS, CATS, 'grouped', 'all', {}), 'bev').items)
    const az = names(group(shelfGroups(ITEMS, CATS, 'grouped', 'all', AZ('bev')), 'bev').items)
    expect(az).not.toEqual(custom)
    // nothing about the items changed — the same data, back to Custom
    expect(names(group(shelfGroups(ITEMS, CATS, 'grouped', 'all', { bev: 'custom' }), 'bev').items)).toEqual(custom)
    expect(ITEMS.map(i => [i.catShelfOrder, i.flatShelfOrder])).toEqual([[1, 1], [2, 4], [3, 2], [1, 3], [2, 5], [4, 6], [1, 7]])
  })

  it('the toggle persists through setSheetMode, which writes only the sheetOrder doc', () => {
    const hook = code('src/hooks/useInventory.js')
    const fn = hook.slice(hook.indexOf('const setSheetMode = useCallback('), hook.indexOf('const setSheetModesLocal'))
    expect(fn).toMatch(/'settings', 'sheetOrder'\), sheetModeWrite\(sheetKey, mode\), \{ merge: true \}/)
    expect(fn).not.toMatch(/items|ShelfOrder/)
    expect(hook).toMatch(/getDoc\(doc\(db, 'tenants', orgId, 'inventory', locId, 'settings', 'sheetOrder'\)\)/)
  })
})

describe('split items: mode is per sheet', () => {
  it('A to Z on one sheet leaves the split item\'s place on its other (Custom) sheet unchanged', () => {
    const before = names(group(shelfGroups(ITEMS, CATS, 'grouped', 'all', {}), 'snk').items)
    const after = names(group(shelfGroups(ITEMS, CATS, 'grouped', 'all', AZ('bev')), 'snk').items)
    expect(after).toEqual(before)
    expect(after[0]).toBe('Watermelon Fizz')
    expect(sheetPosition(ITEMS[5], 'snk')).toBe(0)
  })

  it('and A to Z on the other sheet only: the split item is by name there, by position on its home', () => {
    const g = shelfGroups(ITEMS, CATS, 'grouped', 'all', AZ('snk'))
    expect(names(group(g, 'snk').items)).toEqual(['Cashews', 'Pretzels', 'Watermelon Fizz'])
    expect(names(group(g, 'bev').items)).toEqual(['Zebra Cola', 'apple fizz', 'Mango Soda', 'Watermelon Fizz'])
  })
})

describe('arranging never overwrites an A to Z sheet', () => {
  it('persistReorder refuses an A to Z sheet (defense behind the disabled drag / position boxes)', () => {
    const inv = code('src/routes/Inventory.jsx')
    const fn = inv.slice(inv.indexOf('const persistReorder = useCallback('))
    const guard = fn.indexOf("if (isAZ(sheetModes, viewMode === 'flat' ? FLAT_SHEET_KEY : groupKey)) return")
    expect(guard).toBeGreaterThan(-1)
    expect(guard).toBeLessThan(fn.indexOf('reorderChanges('))
  })
})

describe('item-list export / import round trip keeps the mode', () => {
  it('xlsx: the Sheets tab\'s Order column reads back as the same modes', () => {
    const wb = buildExportWorkbook(XLSX, {
      locationLabel: 'X', periodKey: 'P', exportedAt: 'now', totals: { totalItems: 1, itemsCounted: 0, totalClosingValue: 0, needsReorder: 0 },
      rows: [{ Item: 'Zebra Cola', 'Pack Price': 1, 'Item ID': 'z' }], categories: CATS, modes: AZ('bev'),
    })
    const read = readCatalogWorkbook(XLSX.read(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })))
    expect(read.sheetModes).toEqual({ bev: 'az', snk: 'custom' })
    expect(read.sheetList.map(c => c.key)).toEqual(['bev', 'snk'])
    expect(read.sheetList.every(c => !('order' in c) && !('Order' in c))).toBe(true)   // categories stay clean
  })

  it('csv: the "Sheet," lines carry the Order cell too', () => {
    const csv = buildExportCsv({
      locationLabel: 'X', periodKey: 'P', exportedAt: 'now', totals: { totalItems: 1, itemsCounted: 0, totalClosingValue: 0, needsReorder: 0 },
      rows: [{ Item: 'Zebra Cola', Vendor: 'v', 'Pack Price': 1, 'Item ID': 'z' }], categories: CATS, modes: AZ('snk'),
    })
    const read = readCatalogWorkbook(XLSX.read(csv, { type: 'string', raw: true }))
    expect(read.sheetModes).toEqual({ bev: 'custom', snk: 'az' })
  })

  it('a file from before modes (no Order column) carries no modes', () => {
    expect(parseOrderCell('')).toBeNull()
    expect(parseOrderCell('A to Z')).toBe(ORDER_AZ)
    expect(parseOrderCell('a-z')).toBe(ORDER_AZ)
    expect(parseOrderCell('Custom')).toBe(ORDER_CUSTOM)
  })
})

describe('Replace everything / merge upload', () => {
  it('Replace: every rebuilt sheet → Custom (file order shows), unless the file says A to Z; the flat list too', () => {
    const current = { bev: 'az', snk: 'az', [FLAT_SHEET_KEY]: 'az', old: 'custom' }
    const p = planReplaceSheetModes(current, null)
    expect(p.modes).toEqual({})
    expect(p.switched.sort()).toEqual(['__flat__', 'bev', 'snk'])
    const q = planReplaceSheetModes(current, { bev: 'az', snk: 'custom' })
    expect(q.modes).toEqual({ bev: 'az' })
    expect(q.switched.sort()).toEqual(['__flat__', 'snk'])
    expect(planReplaceSheetModes({}, null)).toEqual({ modes: {}, switched: [] })
  })

  it('Replace confirm names the A to Z sheets that switch to file order', () => {
    const t = catalogLossWarningText({ total: 3, withPar: 0, withPosition: 3, withSplit: 0, withKey: 0, removedCount: 0 }, 'Test Sandbox', 4, ['Beverages', 'All items'])
    expect(t).toMatch(/Sheets set to A to Z will switch to Custom and show the file's order: Beverages, All items\./)
    expect(catalogLossWarningText({ total: 3, withPar: 0, withPosition: 3, withSplit: 0, withKey: 0, removedCount: 0 }, 'X', 4)).not.toMatch(/A to Z/)
  })

  it('Replace stores the modes LAST, after every item is written', async () => {
    const calls = []
    const io = {
      confirm: async () => true, backup: async () => calls.push('backup'), saveCategories: async () => calls.push('cats'),
      deleteItems: async () => calls.push('delete'), writeItems: async () => calls.push('write'),
      saveSheetModes: async m => calls.push(['modes', m]),
    }
    const rows = [{ Description: 'Zebra', 'Pack Price': '$1', Vendor: 'v' }]
    await runCatalogReplace({ rows, headers: Object.keys(rows[0]), existingDocs: [], categories: CATS, meta: {}, sheetModes: { bev: 'az' } }, io)
    expect(calls.at(-1)).toEqual(['modes', { bev: 'az' }])
    expect(calls.indexOf('write')).toBeLessThan(calls.length - 1)
  })

  it('merge never changes a mode; the summary names A to Z sheets it put items on', () => {
    expect(mergeTouchedAZSheets({ bev: 'az', [FLAT_SHEET_KEY]: 'az' }, ['bev', 'snk', 'bev'], true)).toEqual(['bev', FLAT_SHEET_KEY])
    expect(mergeTouchedAZSheets({ bev: 'az', [FLAT_SHEET_KEY]: 'az' }, ['snk'], false)).toEqual([])
    const inv = code('src/routes/Inventory.jsx')
    const merge = inv.slice(inv.indexOf('async function uploadCatalog('), inv.indexOf('async function replaceCatalog('))
    expect(merge).not.toMatch(/sheetOrder|setSheetMode/)
    expect(merge).toMatch(/azSheets/)
  })
})

describe('Copy from another site copies the modes', () => {
  it('sets the target\'s sheetOrder to the source\'s, and a copy only matches when the modes match', () => {
    const ops = planCatalogCopy({ items: [{ id: 'a', data: {} }], categories: CATS, zones: null, sheetOrder: { bev: 'az' } }, { items: [] })
    expect(ops).toContainEqual({ type: 'set', path: 'settings/sheetOrder', data: { modes: { bev: 'az' } } })
    const base = { items: [{ id: 'a', data: {} }], categories: CATS, zones: null }
    expect(catalogsMatch({ ...base, sheetOrder: { bev: 'az' } }, { ...base, sheetOrder: null })).toBe(false)
    expect(catalogsMatch({ ...base, sheetOrder: { bev: 'az' } }, { ...base, sheetOrder: { bev: 'az' } })).toBe(true)
  })
})

describe('wiring', () => {
  it('a sheet created in Manage categories starts as A to Z', () => {
    const modal = code('src/components/inventory/CategoryManagerModal.jsx')
    expect(modal).toMatch(/persist\(\[\.\.\.cats, \{ key, label, color, bg, keywords: \[\] \}\]\)\.then\(ok => \{ if \(ok\) onSheetCreated\?\.\(key\) \}\)/)
    expect(code('src/routes/Inventory.jsx')).toMatch(/onSheetCreated=\{\(key\) => setSheetMode\(key, 'az'\)/)
  })

  it('the print dialog and the export get the location\'s modes', () => {
    const inv = code('src/routes/Inventory.jsx')
    expect(inv).toMatch(/<CountSheetPrintModal[\s\S]{0,120}modes=\{sheetModes\}/)
    expect(code('src/components/inventory/CountSheetPrintModal.jsx')).toMatch(/buildCountSheets\(items, categories, selected === ALL \? \{ modes \} : \{ only: selected, modes \}\)/)
    expect(inv).toMatch(/modes: sheetModes,/)
  })

  it('the flat view is labelled "All items", not "All Items (A–Z)"', () => {
    const inv = code('src/routes/Inventory.jsx')
    expect(inv).not.toMatch(/All Items \(A[–-]Z\)/)
    expect(inv).toMatch(/cat\.isFlat \? \([\s\S]{0,400}?>\s*All items\s*</)
  })
})
