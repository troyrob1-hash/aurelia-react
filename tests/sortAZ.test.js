/**
 * "Sort A to Z" planner (Edit sheet mode). A hand-added item goes to the END of
 * its sheet and a renamed item keeps its old place (CR_Best Buy, Dec 2026:
 * PEANUT BUTTER CRISPIE BAR last on Pantry / Snacks; "HAZEL NUT PREPACKS" →
 * "COFFEE HAZEL NUT PREPACKS" left at its H slot), so a sheet drifts out of
 * alphabetical order. planSortAZ puts one sheet back in A to Z order with the
 * SAME writes Arrange makes.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import { planSortAZ } from '../src/lib/shelfOrder'
import { byShelfOn, byShelf, sheetPosition } from '../src/lib/countSheets'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const POSITION_FIELDS = ['catShelfOrder', 'sheetShelfOrder', 'flatShelfOrder']

// one-sheet item on `cat`
const one = (id, name, cat, catShelfOrder, extra = {}) =>
  ({ id, name, _cat: cat, countCategories: [], catShelfOrder, flatShelfOrder: null, sheetShelfOrder: {},
     qty: 3, eaches: 1, parLevel: 6, category: cat, ...extra })
// split item counted on `cats` (home first)
const split = (id, name, cats, catShelfOrder, sheetShelfOrder = {}) =>
  ({ ...one(id, name, cats[0], catShelfOrder), countCategories: cats, sheetShelfOrder })

const onSheet = (items, key) => items.filter(i => (i.countCategories.length >= 2 ? i.countCategories : [i._cat]).includes(key)).sort(byShelfOn(key))
const names = list => list.map(i => i.name)
// Apply planned writes the way persistReorder + applyItemPatches do (sheetShelfOrder merges key by key).
const apply = (items, changes) => items.map(i => {
  const c = changes.find(x => String(x.id) === String(i.id))
  if (!c) return i
  const next = { ...i, ...c.data }
  if (c.data.sheetShelfOrder) next.sheetShelfOrder = { ...(i.sheetShelfOrder || {}), ...c.data.sheetShelfOrder }
  return next
})

describe('category sheet', () => {
  const ITEMS = [
    one('a', 'Zebra Cakes', 'snk', 1),
    one('b', 'almond joy', 'snk', 2),
    one('c', 'PEANUT BUTTER CRISPIE BAR', 'snk', 4),   // hand-added: appended last
    one('d', 'Banana Chips', 'snk', 3),
    one('x', 'Coke', 'bev', 1),                        // another sheet
  ]

  it('orders the sheet A to Z, case-insensitively', () => {
    const plan = planSortAZ(onSheet(ITEMS, 'snk'), 'snk')
    const after = onSheet(apply(ITEMS, plan.changes), 'snk')
    expect(names(after)).toEqual(['almond joy', 'Banana Chips', 'PEANUT BUTTER CRISPIE BAR', 'Zebra Cakes'])
    expect(plan.alreadySorted).toBe(false)
  })

  it('writes catShelfOrder for one-sheet items, ONLY for items whose position changes', () => {
    // display: Zebra(1) almond(2) Banana(3) PB(4) → A-Z: almond Banana PB Zebra
    const plan = planSortAZ(onSheet(ITEMS, 'snk'), 'snk')
    expect(plan.changes).toEqual([
      { id: 'b', pos: 1, data: { catShelfOrder: 1 } },
      { id: 'd', pos: 2, data: { catShelfOrder: 2 } },
      { id: 'c', pos: 3, data: { catShelfOrder: 3 } },
      { id: 'a', pos: 4, data: { catShelfOrder: 4 } },
    ])
    const partly = [one('p', 'Apple', 'snk', 1), one('q', 'Cherry', 'snk', 2), one('r', 'Banana', 'snk', 3)]
    expect(planSortAZ(onSheet(partly, 'snk'), 'snk').changes.map(c => c.id)).toEqual(['r', 'q'])   // Apple stays at 1: not written
  })

  it('never writes counts, categories, par levels — only a position field', () => {
    const { changes } = planSortAZ(onSheet(ITEMS, 'snk'), 'snk')
    for (const c of changes) for (const k of Object.keys(c.data)) expect(POSITION_FIELDS).toContain(k)
  })

  it('does not touch other sheets', () => {
    const { changes } = planSortAZ(onSheet(ITEMS, 'snk'), 'snk')
    expect(changes.map(c => c.id)).not.toContain('x')
    expect(onSheet(apply(ITEMS, changes), 'bev')).toEqual(onSheet(ITEMS, 'bev'))
  })

  it('a renamed item moves to its new alphabetical place (rename alone never re-sorted)', () => {
    const items = [one('h', 'COFFEE HAZEL NUT PREPACKS', 'bev', 54), one('g', 'GATORADE', 'bev', 50), one('l', 'Lemonade', 'bev', 60)]
    expect(names(onSheet(items, 'bev'))).toEqual(['GATORADE', 'COFFEE HAZEL NUT PREPACKS', 'Lemonade'])
    expect(names(onSheet(apply(items, planSortAZ(onSheet(items, 'bev'), 'bev').changes), 'bev')))
      .toEqual(['COFFEE HAZEL NUT PREPACKS', 'GATORADE', 'Lemonade'])
  })

  it('unpositioned items are numbered too, so a later hand-add still lands after them', () => {
    const items = [one('a', 'Banana', 'snk', null), one('b', 'Apple', 'snk', null)]
    const after = apply(items, planSortAZ(onSheet(items, 'snk'), 'snk').changes)
    expect(after.map(i => [i.name, i.catShelfOrder])).toEqual([['Banana', 2], ['Apple', 1]])
  })

  it('already A to Z and numbered 1..N → alreadySorted, nothing to write', () => {
    const items = [one('a', 'Apple', 'snk', 1), one('b', 'banana', 'snk', 2), one('c', 'Cherry', 'snk', 3)]
    const plan = planSortAZ(onSheet(items, 'snk'), 'snk')
    expect(plan.alreadySorted).toBe(true)
    expect(plan.changes).toEqual([])
  })

  it('names equal ignoring case keep their current relative order', () => {
    const items = [one('2', 'cola', 'bev', 1), one('1', 'Apple', 'bev', 2), one('3', 'COLA', 'bev', 3)]
    expect(planSortAZ(onSheet(items, 'bev'), 'bev').orderedIds).toEqual(['1', '2', '3'])
    const flipped = [one('3', 'COLA', 'bev', 1), one('1', 'Apple', 'bev', 2), one('2', 'cola', 'bev', 3)]
    expect(planSortAZ(onSheet(flipped, 'bev'), 'bev').orderedIds).toEqual(['1', '3', '2'])
  })
})

describe('split items (counted on several sheets)', () => {
  // S is on bar (home) and snk. On bar it sits first; on snk it is at sheet place 3.
  const ITEMS = [
    split('s', 'Zesty Mix', ['bar', 'snk'], 1, { snk: 3 }),
    one('b1', 'Espresso', 'bar', 2),
    one('n1', 'Almonds', 'snk', 1),
    one('n2', 'Pretzels', 'snk', 2),
  ]

  it('sorting one sheet writes sheetShelfOrder[that sheet] only — never the shared catShelfOrder', () => {
    const { changes } = planSortAZ(onSheet(ITEMS, 'bar'), 'bar')
    const s = changes.find(c => c.id === 's')
    expect(s.data).toEqual({ sheetShelfOrder: { bar: 2 } })
    expect(s.data).not.toHaveProperty('catShelfOrder')
  })

  it("the split item's position on its OTHER sheet is unchanged", () => {
    const before = sheetPosition(ITEMS[0], 'snk')
    const after = apply(ITEMS, planSortAZ(onSheet(ITEMS, 'bar'), 'bar').changes)
    expect(sheetPosition(after[0], 'snk')).toBe(before)
    expect(names(onSheet(after, 'snk'))).toEqual(names(onSheet(ITEMS, 'snk')))
    expect(names(onSheet(after, 'bar'))).toEqual(['Espresso', 'Zesty Mix'])
  })
})

describe('flat All items list', () => {
  const ITEMS = [
    { ...one('a', 'Zebra', 'snk', 5), flatShelfOrder: 1 },
    { ...one('b', 'apple', 'bev', 1), flatShelfOrder: 2 },
    { ...split('s', 'Mango', ['bar', 'snk'], 2, { snk: 9 }), flatShelfOrder: 3 },
  ]
  const flat = list => [...list].sort(byShelf('flatShelfOrder'))

  it('orders the whole list A to Z and writes flatShelfOrder ONLY (no sheet positions)', () => {
    const plan = planSortAZ(flat(ITEMS), null)
    // shown: Zebra(1) apple(2) Mango(3) → apple, Mango, Zebra
    expect(plan.changes).toEqual([
      { id: 'b', pos: 1, data: { flatShelfOrder: 1 } },
      { id: 's', pos: 2, data: { flatShelfOrder: 2 } },
      { id: 'a', pos: 3, data: { flatShelfOrder: 3 } },
    ])
    expect(names(flat(apply(ITEMS, plan.changes)))).toEqual(['apple', 'Mango', 'Zebra'])
  })
})

describe('same comparator as the screen', () => {
  it('planSortAZ sorts with byName imported from countSheets (no local comparator)', () => {
    const src = readFileSync(resolve(ROOT, 'src/lib/shelfOrder.js'), 'utf8')
    expect(src).toMatch(/import \{[^}]*\bbyName\b[^}]*\} from '@\/lib\/countSheets'/)
    const fn = src.slice(src.indexOf('export function planSortAZ'))
    expect(fn).toMatch(/\.sort\(byName\)/)
    expect(fn).not.toMatch(/localeCompare/)
  })
})

describe('the flat view does not promise A to Z', () => {
  it('the counting table header reads "All items", not "All Items (A–Z)"', () => {
    const inv = readFileSync(resolve(ROOT, 'src/routes/Inventory.jsx'), 'utf8')
    expect(inv).not.toMatch(/All Items \(A[–-]Z\)/)
    expect(inv).toMatch(/cat\.isFlat \? \([\s\S]{0,400}?>\s*All items\s*</)
  })
})
