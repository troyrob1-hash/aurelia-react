/**
 * Printed count sheets, laid out by a real browser (headless Chrome) with
 * EVERY stylesheet in src/ loaded — not just countSheetPrint.css.
 *
 * Why a browser: the static CSS checks in countSheets.test.js could not see
 * app CSS leaking onto the sheet. A printed letter page lays out at ~720–816px,
 * under the app's phone breakpoints, and CSS modules do not scope bare element
 * selectors — so Inventory.module.css's `td { padding: 8px 4px !important }`
 * made rows print ~40px instead of 0.32in, and 22 rows overflowed a fixed-height
 * sheet onto the top of the next one (last row + footer over the next title).
 * Dashboard.module.css's `td:nth-child(4|5) { display: none }` would likewise
 * drop the Eaches and Notes columns.
 */
// @vitest-environment node
import { describe, it, expect, afterAll } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'fs'
import { resolve, dirname, join } from 'path'
import { fileURLToPath } from 'url'
import { renderToStaticMarkup } from 'react-dom/server'
import puppeteer from 'puppeteer'
import { CountSheetPages } from '../src/components/inventory/CountSheetPrintModal'
import { buildCountSheets, paginateSheets, ROWS_PER_PAGE, SHEET_COLUMNS } from '../src/lib/countSheets'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const cssFiles = dir => readdirSync(dir).flatMap(f => {
  const p = join(dir, f)
  return statSync(p).isDirectory() ? cssFiles(p) : f.endsWith('.css') ? [p] : []
})
const ALL_APP_CSS = cssFiles(resolve(ROOT, 'src')).map(p => readFileSync(p, 'utf8')).join('\n')

const IN = 96                       // CSS px per inch
const ROW = 0.32 * IN               // designed row height
const SHEET_MAX = 10 * IN           // letter (11in) minus 0.5in margins
const CATS = [{ key: 'bev', label: 'Beverages' }, { key: 'snk', label: 'Snacks' }]
const LONG = 'Extra Long Item Name That Goes On And On Beyond Any Reasonable Column Width '
const mk = (cat, n, name) => Array.from({ length: n }, (_, i) => ({ id: `${cat}${i}`, name: name(i), _cat: cat, packSize: 24, unit: 'case' }))

const SCENARIOS = {
  // a full page (exactly ROWS_PER_PAGE rows) plus a second page, then a one-row sheet
  full: [...mk('bev', ROWS_PER_PAGE + 8, i => `Beverage ${i + 1}`), ...mk('snk', 1, () => 'Zebra Cakes')],
  longNames: [...mk('bev', ROWS_PER_PAGE + 3, i => `${LONG}${i}`), ...mk('snk', 2, i => `${LONG}snack ${i}`)],
}

const doc = items => {
  const pages = paginateSheets(buildCountSheets(items, CATS))
  const sheets = renderToStaticMarkup(
    <div id="count-sheet-print-root">
      <CountSheetPages pages={pages} locationLabel="Test Sandbox" periodKey="2026-P11-W5" printedAt="11/30/2026" />
    </div>,
  )
  return {
    pages,
    html: `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1.0">
      <style>${ALL_APP_CSS}</style></head>
      <body><div id="root"><div style="height:3000px">app</div></div>${sheets}</body></html>`,
  }
}

// `npm test` is also the Netlify `prebuild` gate, and the build image cannot run
// headless Chrome. Where Chrome can't launch, skip LOUDLY rather than block the
// deploy; anywhere it does launch (every dev machine), every assertion runs.
let browser = null, launchError = null
try { browser = await puppeteer.launch({ headless: true }) } catch (e) { launchError = e }
if (!browser) console.warn(`\n[countSheetPrintLayout] SKIPPED — headless Chrome failed to launch: ${String(launchError?.message || launchError).split('\n')[0]}\n`)
afterAll(async () => { await browser?.close() })

describe.skipIf(!browser).each(Object.keys(SCENARIOS))('printed count sheets with all app CSS loaded (%s)', scen => {
  const { pages, html } = doc(SCENARIOS[scen])

  // Chrome evaluates media queries against the printed page box, which depends on
  // paper, printer margins and scale — cover the whole band under the app's breakpoints.
  it.each([720, 768, 816])('at a %ipx print layout: rows are 0.32in, all columns show, no sheet outgrows the page', async width => {
    const p = await browser.newPage()
    try {
      await p.setContent(html)
      await p.emulateMediaType('print')
      await p.setViewport({ width, height: 1000 })
      const m = await p.evaluate(() => [...document.querySelectorAll('#count-sheet-print-root .cs-page')].map(pg => ({
        contentH: pg.scrollHeight,
        rowHs: [...pg.querySelectorAll('tbody tr')].map(tr => tr.getBoundingClientRect().height),
        visibleCols: [...pg.querySelectorAll('tbody tr')].map(tr => [...tr.cells].filter(td => td.getBoundingClientRect().width > 0).length),
      })))
      expect(m).toHaveLength(pages.length)
      for (const pg of m) {
        for (const h of pg.rowHs) expect(h).toBeCloseTo(ROW, 0)
        for (const n of pg.visibleCols) expect(n).toBe(SHEET_COLUMNS.length)
        expect(pg.contentH).toBeLessThanOrEqual(SHEET_MAX)
      }
    } finally { await p.close() }
  }, 60_000)

  it.each([1, 1.1])('print-to-PDF at %sx scale has exactly as many pages as the dialog says', async scale => {
    const p = await browser.newPage()
    try {
      await p.setContent(html)
      const pdf = Buffer.from(await p.pdf({ format: 'letter', preferCSSPageSize: true, scale })).toString('latin1')
      expect((pdf.match(/\/Type\s*\/Page[^s]/g) || []).length).toBe(pages.length)
    } finally { await p.close() }
  }, 60_000)
})

describe('print CSS never gives a sheet a fixed height content could exceed', () => {
  const CSS = readFileSync(resolve(ROOT, 'src/components/inventory/countSheetPrint.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  it('the printed .cs-page uses min-height, not height', () => {
    const print = CSS.slice(CSS.indexOf('@media print'))
    const rule = print.match(/\.cs-page \{([^}]*)\}/)[1]
    expect(rule).toMatch(/min-height:\s*9\.9in/)
    expect(rule).not.toMatch(/(^|[;\s])height:\s*\d/)
  })
})
