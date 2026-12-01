// @vitest-environment jsdom

// The per-sheet order setting in Edit sheet mode, through the REAL ArrangeList
// + useDragReorder. Groups come from the same shelfGroups the screen uses.
//   - each sheet header shows its mode (A to Z / Custom) as a two-option control
//   - switching calls onSetOrderMode only — never onReorder (nothing rewritten)
//   - an A to Z sheet can't be arranged: no drag handle, position boxes
//     disabled, a hint to switch to Custom; typing writes nothing
//   - after a switch the list shows the new order at once (useDragReorder
//     re-seeds on a mode change, not just a membership change)

import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import ArrangeList from '../src/components/inventory/ArrangeList'
import { shelfGroups, FLAT_SHEET_KEY } from '../src/lib/sheetOrder'

afterEach(cleanup)

const CATS = [{ key: 'bev', label: 'Beverages', color: '#000', bg: '#fff' }, { key: 'snk', label: 'Snacks', color: '#000', bg: '#fff' }]
const it_ = (id, name, cat, pos, flat) => ({ id, name, _cat: cat, countCategories: [], catShelfOrder: pos, flatShelfOrder: flat, sheetShelfOrder: {} })
const ITEMS = [it_('z', 'Zebra Cola', 'bev', 1, 1), it_('a', 'Apple Fizz', 'bev', 2, 3), it_('m', 'Mango Soda', 'bev', 3, 2), it_('p', 'Pretzels', 'snk', 1, 4), it_('c', 'Cashews', 'snk', 2, 5)]

const rows = sheet => screen.getAllByLabelText(new RegExp(`^Position of .* on ${sheet}$`))
  .map(b => b.getAttribute('aria-label').replace(/^Position of (.*) on .*$/, '$1'))
const radio = (sheet, label) => screen.getByRole('radio', { name: `${sheet}: ${label}` })

function setup(modes = {}, viewMode = 'grouped') {
  const onReorder = vi.fn()
  const onSetOrderMode = vi.fn()
  const props = m => ({ groups: shelfGroups(ITEMS, CATS, viewMode, 'all', m), viewMode, onReorder, onSetOrderMode })
  const utils = render(<ArrangeList {...props(modes)} />)
  return { onReorder, onSetOrderMode, rerenderWith: m => utils.rerender(<ArrangeList {...props(m)} />) }
}

describe('order setting on each sheet header', () => {
  it('shows the current mode: missing = Custom', () => {
    setup({ bev: 'az' })
    expect(radio('Beverages', 'A to Z').getAttribute('aria-checked')).toBe('true')
    expect(radio('Beverages', 'Custom').getAttribute('aria-checked')).toBe('false')
    expect(radio('Snacks', 'Custom').getAttribute('aria-checked')).toBe('true')
  })

  it('switching calls onSetOrderMode only — no reorder write, no confirm', () => {
    const { onReorder, onSetOrderMode } = setup()
    fireEvent.click(radio('Beverages', 'A to Z'))
    expect(onSetOrderMode).toHaveBeenCalledWith('bev', 'az')
    expect(onReorder).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(radio('Snacks', 'Custom'))            // already Custom → no-op
    expect(onSetOrderMode).toHaveBeenCalledTimes(1)
  })

  it('after a switch the list shows the new order at once, and switching back restores the custom order', () => {
    const { rerenderWith } = setup()
    expect(rows('Beverages')).toEqual(['Zebra Cola', 'Apple Fizz', 'Mango Soda'])
    rerenderWith({ bev: 'az' })
    expect(rows('Beverages')).toEqual(['Apple Fizz', 'Mango Soda', 'Zebra Cola'])
    rerenderWith({ bev: 'custom' })
    expect(rows('Beverages')).toEqual(['Zebra Cola', 'Apple Fizz', 'Mango Soda'])
  })
})

describe('an A to Z sheet cannot be arranged', () => {
  it('position boxes are disabled, the grip has no drag handle, and the sheet says how to arrange', () => {
    setup({ bev: 'az' })
    const bevBoxes = screen.getAllByLabelText(/ on Beverages$/)
    expect(bevBoxes.every(b => b.disabled)).toBe(true)
    expect(screen.getAllByLabelText(/ on Snacks$/).every(b => !b.disabled)).toBe(true)
    expect(screen.getByText('A to Z. Switch to Custom to arrange.')).toBeTruthy()
    expect(screen.getAllByTitle('Drag to reorder')).toHaveLength(2)          // Snacks' two rows only
    expect(screen.getAllByTitle('A to Z — switch to Custom to arrange').length).toBeGreaterThanOrEqual(3)
  })

  it('typing a position on an A to Z sheet writes nothing', () => {
    const { onReorder } = setup({ bev: 'az' })
    const box = screen.getByLabelText('Position of Zebra Cola on Beverages')
    box.focus()
    fireEvent.change(box, { target: { value: '1' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    fireEvent.blur(box)
    expect(onReorder).not.toHaveBeenCalled()
    expect(rows('Beverages')).toEqual(['Apple Fizz', 'Mango Soda', 'Zebra Cola'])
  })

  it('a drag attempt on an A to Z sheet writes nothing (no handle to grab)', () => {
    const { onReorder } = setup({ bev: 'az' })
    const grip = screen.getAllByTitle('A to Z — switch to Custom to arrange')[0]
    fireEvent.pointerDown(grip, { clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(grip, { clientY: 200, pointerId: 1 })
    fireEvent.pointerUp(grip, { clientY: 200, pointerId: 1 })
    expect(onReorder).not.toHaveBeenCalled()
  })

  it('a Custom sheet still arranges as before', () => {
    const { onReorder } = setup({ bev: 'az' })
    const box = screen.getByLabelText('Position of Cashews on Snacks')
    box.focus()
    fireEvent.change(box, { target: { value: '1' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onReorder).toHaveBeenCalledWith('snk', ['c', 'p'])
  })
})

describe('flat "All items" list', () => {
  it('has its own setting, labelled "All items"', () => {
    const { onSetOrderMode } = setup({ [FLAT_SHEET_KEY]: 'az' }, 'flat')
    expect(screen.getByText('All items')).toBeTruthy()
    expect(radio('All items', 'A to Z').getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText('A to Z. Switch to Custom to arrange.')).toBeTruthy()
    fireEvent.click(radio('All items', 'Custom'))
    expect(onSetOrderMode).toHaveBeenCalledWith(FLAT_SHEET_KEY, 'custom')
  })
})
