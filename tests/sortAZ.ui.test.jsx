// @vitest-environment jsdom

// "Sort A to Z" through the REAL ArrangeList + useDragReorder. onReorder is what
// Inventory wires to persistReorder (the Arrange write path), so a confirmed
// sort must reach it with the sheet's A-Z order — and the screen must show that
// order at once (useDragReorder only re-seeds on a membership change).

import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import ArrangeList from '../src/components/inventory/ArrangeList'

afterEach(cleanup)

const item = (id, name, cat, pos, extra = {}) => ({ id, name, _cat: cat, countCategories: [], catShelfOrder: pos, flatShelfOrder: pos, ...extra })
const GROUPS = [
  { key: 'snk', label: 'Pantry / Snacks', color: '#000', bg: '#fff',
    items: [item('z', 'Zebra Cakes', 'snk', 1), item('a', 'almond joy', 'snk', 2), item('p', 'PEANUT BUTTER CRISPIE BAR', 'snk', 3)] },
  { key: 'bev', label: 'Beverages', color: '#000', bg: '#fff',
    items: [item('c', 'Coke', 'bev', 1), item('s', 'Sprite', 'bev', 2)] },   // already A-Z
]
const rowNames = sheet => screen.getAllByLabelText(new RegExp(`^Position of .* on ${sheet}$`))
  .map(b => b.getAttribute('aria-label').replace(/^Position of (.*) on .*$/, '$1'))

function setup(groups = GROUPS, viewMode = 'grouped') {
  const onReorder = vi.fn()
  render(<ArrangeList groups={groups} viewMode={viewMode} onReorder={onReorder} />)
  return { onReorder }
}

describe('Sort A to Z in Edit sheet mode', () => {
  it('each sheet has its own button; one already in A to Z order is disabled', () => {
    setup()
    expect(screen.getByRole('button', { name: 'Sort Pantry / Snacks A to Z' }).disabled).toBe(false)
    expect(screen.getByRole('button', { name: 'Sort Beverages A to Z' }).disabled).toBe(true)
  })

  it('asks first: the dialog names the sheet and says the custom order will be replaced; Cancel writes nothing', () => {
    const { onReorder } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Sort Pantry / Snacks A to Z' }))
    const dlg = screen.getByRole('dialog', { name: 'Sort Pantry / Snacks A to Z' })
    expect(dlg.textContent).toContain('Sort “Pantry / Snacks” A to Z?')
    expect(dlg.textContent).toMatch(/replaces the current custom order of Pantry \/ Snacks/)
    fireEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onReorder).not.toHaveBeenCalled()
    expect(rowNames('Pantry / Snacks')).toEqual(['Zebra Cakes', 'almond joy', 'PEANUT BUTTER CRISPIE BAR'])
  })

  it('confirm: the screen shows A to Z at once and onReorder gets that sheet only, in A to Z order', () => {
    const { onReorder } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Sort Pantry / Snacks A to Z' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sort A to Z' }))
    expect(onReorder).toHaveBeenCalledTimes(1)
    expect(onReorder).toHaveBeenCalledWith('snk', ['a', 'p', 'z'])
    expect(rowNames('Pantry / Snacks')).toEqual(['almond joy', 'PEANUT BUTTER CRISPIE BAR', 'Zebra Cakes'])
    expect(rowNames('Beverages')).toEqual(['Coke', 'Sprite'])
    expect(screen.getByRole('button', { name: 'Sort Pantry / Snacks A to Z' }).disabled).toBe(true)
  })

  it('flat view: one "All items" sheet with its own Sort A to Z', () => {
    const flat = [{ key: '__flat__', isFlat: true, label: null, items: [item('z', 'Zebra', 'snk', 1), item('a', 'Apple', 'bev', 2)] }]
    const { onReorder } = setup(flat, 'flat')
    expect(screen.getByText('All items')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Sort All items A to Z' }))
    expect(screen.getByRole('dialog').textContent).toContain('Sort “All items” A to Z?')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sort A to Z' }))
    expect(onReorder).toHaveBeenCalledWith('__flat__', ['a', 'z'])
  })
})
