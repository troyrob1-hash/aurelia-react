import { useEffect, useState } from 'react'
import { GripVertical } from 'lucide-react'
import { useDragReorder } from '@/hooks/useDragReorder'
import { parsePositionInput } from '@/lib/shelfOrder'
import { ORDER_AZ, ORDER_CUSTOM } from '@/lib/sheetOrder'
import { isSplitItem } from '@/lib/buckets'

// Stage 2b: LIVE drag-to-reorder arrange view. Renders the same `displayGroups`
// the count table uses (always shelf-order-sorted by default) as a plain div
// list — a grip handle + item name + current shelf position per row, NO
// counting inputs. All drag mechanics live in
// useDragReorder; this file is pure presentation. Within-group drag only
// (grouped view); flat view reorders across the single flat group. On drop the
// hook calls onReorder(groupKey, orderedIds), which the parent persists.
//
// Grouped view only: each row's place on its sheet (1..N, NOT the stored
// catShelfOrder — upload positions are file-wide, e.g. #37/#52/#90) is an
// editable box. Typing a place calls the hook's moveTo — the same optimistic
// order + the same onReorder as a drop — so a typed move IS a drag to that
// slot. Flat view keeps the read-only number: its place means something
// different (whole list, no category).
//
// Kept in its own file and wrapped by an ErrorBoundary in the parent so the
// drag logic can never take down the counting page.
//
// Props:
//   groups    — displayGroups (each: {key, label, color, bg, isFlat?, items[]})
//   viewMode  — 'grouped' | 'flat'; selects which shelf field to display
//   onReorder — (groupKey, orderedIds) => void|Promise, fired once on drop
//               and on a typed move — never on an A to Z sheet
//   onSetOrderMode — (sheetKey, 'az'|'custom') => void|Promise: the per-sheet
//               order setting (sheetOrder.js). Each group carries orderMode.
//               An A to Z sheet lists by name and can't be arranged: no drag,
//               no position boxes, just a hint to switch to Custom.
//   filtersActive — search, Key items or a zone is picked (they don't apply here;
//                   a picked category does — it shows that whole sheet)
export default function ArrangeList({ groups, viewMode, onReorder, onSetOrderMode, filtersActive = false }) {
  const field = viewMode === 'flat' ? 'flatShelfOrder' : 'catShelfOrder'
  const { groups: liveGroups, getHandleProps, registerRow, draggingId, moveTo } =
    useDragReorder({ groups, onReorder })

  if (!liveGroups || liveGroups.length === 0) {
    return (
      <div style={{ padding: 24, textAlign: 'center', color: '#94a3b8', fontSize: 13 }}>
        No items to arrange.
      </div>
    )
  }

  const hasSplit = liveGroups.some(g => g.items.some(isSplitItem))

  return (
    <div>
      <div style={{
        padding: '8px 14px', fontSize: 12, color: '#92400e',
        background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8,
        margin: '0 0 12px',
      }}>
        Editing the sheet — counting is paused.{' '}
        {viewMode === 'flat'
          ? 'Drag items into one flat shelf order across all items.'
          : 'Drag items into shelf order within each category group.'}{' '}
        {viewMode === 'flat' ? '' : 'Or type a position number and press Enter. '}
        Order saves automatically.
        {filtersActive && (
          <div style={{ marginTop: 4 }}>
            Search and the Key items / zone choices don't apply while arranging — you're ordering {viewMode === 'flat' ? 'the full item list' : 'every item on each sheet'}.
          </div>
        )}
        {viewMode !== 'flat' && hasSplit && (
          <div style={{ marginTop: 4 }}>
            Items marked ⇄ are counted on more than one sheet. Each sheet keeps its own order — moving one here doesn't move it on its other sheets.
          </div>
        )}
      </div>

      {liveGroups.map(g => (
        <div key={g.key} style={{ marginBottom: 16 }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8,
            padding: '6px 8px 6px 14px', fontSize: 13, fontWeight: 600,
            color: g.isFlat ? '#0f172a' : g.color,
            background: g.isFlat ? '#f8fafc' : g.bg,
            borderRadius: '8px 8px 0 0', border: '1px solid #e2e8f0', borderBottom: 'none',
          }}>
            <span style={{ flex: 1, minWidth: 0 }}>
              {sheetName(g)}
              <span style={{ marginLeft: 8, fontWeight: 500, color: '#64748b' }}>{g.items.length}</span>
            </span>
            <OrderModeToggle group={g} onSetOrderMode={onSetOrderMode} />
          </div>

          <div style={{ border: '1px solid #e2e8f0', borderRadius: '0 0 8px 8px' }}>
            {g.orderMode === ORDER_AZ && (
              <div style={{ padding: '7px 12px', fontSize: 12, color: '#475569', background: '#f8fafc', borderBottom: '1px solid #f1f5f9' }}>
                A to Z. Switch to Custom to arrange.
              </div>
            )}
            {g.items.map((item, idx) => {
              const az = g.orderMode === ORDER_AZ
              const pos = item[field]
              const isDragging = draggingId === item.id
              return (
                <div
                  key={item.id}
                  ref={el => registerRow(g.key, item.id, el)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '10px 12px',
                    borderTop: idx === 0 ? 'none' : '1px solid #f1f5f9',
                    background: isDragging ? '#ecfdf5' : '#fff',
                    boxShadow: isDragging ? '0 6px 16px rgba(15,23,42,0.12)' : 'none',
                    borderRadius: isDragging ? 6 : 0,
                    position: 'relative',
                    zIndex: isDragging ? 2 : 1,
                    opacity: isDragging ? 0.95 : 1,
                    transition: isDragging ? 'none' : 'background 0.12s',
                  }}
                >
                  {az ? (
                    <span aria-hidden="true" title="A to Z — switch to Custom to arrange" style={{ cursor: 'default', opacity: 0.35 }}>
                      <GripVertical size={16} color="#cbd5e1" style={{ display: 'block' }} />
                    </span>
                  ) : (
                    <span
                      {...getHandleProps(g.key, item.id)}
                      title="Drag to reorder"
                    >
                      <GripVertical size={16} color={isDragging ? '#1D9E75' : '#cbd5e1'} style={{ display: 'block' }} />
                    </span>
                  )}
                  <span style={{
                    flex: 1, fontSize: 13, color: '#0f172a', minWidth: 0,
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    userSelect: 'none',
                  }}>
                    {item.name}
                    {!g.isFlat && isSplitItem(item) && (
                      <span title="Counted on more than one sheet — each sheet has its own position" style={{ marginLeft: 6, color: '#b45309' }}>⇄</span>
                    )}
                  </span>
                  {g.isFlat ? (
                    <span style={{ fontSize: 12, color: '#94a3b8', fontVariantNumeric: 'tabular-nums' }}>
                      {pos != null ? `#${pos}` : '—'}
                    </span>
                  ) : (
                    <PositionBox
                      place={idx + 1}
                      label={`Position of ${item.name} on ${g.label}`}
                      disabled={az}
                      onCommit={n => { if (!az) moveTo(g.key, item.id, n) }}
                    />
                  )}
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

const sheetName = g => (g.isFlat ? 'All items' : g.label)

// The sheet's order SETTING (sheetOrder.js) — two-state, shows the current mode.
// Nothing is destroyed either way: A to Z ignores saved positions without
// deleting them, so switching back to Custom shows the saved order exactly.
function OrderModeToggle({ group, onSetOrderMode }) {
  const mode = group.orderMode === ORDER_AZ ? ORDER_AZ : ORDER_CUSTOM
  const name = sheetName(group)
  const opt = (value, label) => {
    const on = mode === value
    return (
      <button
        type="button"
        role="radio"
        aria-checked={on}
        aria-label={`${name}: ${label}`}
        disabled={!onSetOrderMode}
        onClick={() => { if (!on) onSetOrderMode?.(group.key, value) }}
        style={{
          padding: '3px 10px', fontSize: 12, fontWeight: 600, border: 'none',
          background: on ? '#0f172a' : '#fff', color: on ? '#fff' : '#475569',
          cursor: on || !onSetOrderMode ? 'default' : 'pointer',
        }}
      >{label}</button>
    )
  }
  return (
    <span
      role="radiogroup"
      aria-label={`Order of ${name}`}
      title={mode === ORDER_AZ ? 'Listed by name. Renamed and new items fall into place.' : 'Your saved order. New items go to the end.'}
      style={{ display: 'inline-flex', flexShrink: 0, border: '1px solid #cbd5e1', borderRadius: 6, overflow: 'hidden' }}
    >
      {opt(ORDER_AZ, 'A to Z')}
      {opt(ORDER_CUSTOM, 'Custom')}
    </span>
  )
}

// The editable sheet place. Commits on Enter or blur; Escape reverts. Anything
// that isn't a whole number (blank, 2.5, "abc") reverts and writes nothing.
// Re-syncs to `place` whenever the row's place changes (its own move or a
// neighbour's), so the box always shows the real 1..N after a move.
function PositionBox({ place, label, onCommit, disabled = false }) {
  const [draft, setDraft] = useState(String(place))
  useEffect(() => { setDraft(String(place)) }, [place])

  const commit = () => {
    if (disabled) { setDraft(String(place)); return }   // A to Z sheet: never a move
    const n = parsePositionInput(draft)
    if (n == null || n === place) { setDraft(String(place)); return }
    onCommit(n)
    setDraft(String(place))   // the real new place arrives via `place`
  }

  return (
    <input
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      aria-label={label}
      disabled={disabled}
      title={disabled ? 'A to Z — switch to Custom to arrange' : undefined}
      value={disabled ? String(place) : draft}
      onChange={e => setDraft(e.target.value)}
      onFocus={e => e.target.select()}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() }
        else if (e.key === 'Escape') { e.preventDefault(); setDraft(String(place)); e.currentTarget.dataset.cancel = '1'; e.currentTarget.blur() }
      }}
      onBlur={e => {
        if (e.currentTarget.dataset.cancel) { delete e.currentTarget.dataset.cancel; return }
        commit()
      }}
      style={{
        width: 48, padding: '4px 6px', fontSize: 12, textAlign: 'center',
        border: '1px solid #e2e8f0', borderRadius: 6, color: '#0f172a',
        fontVariantNumeric: 'tabular-nums', background: disabled ? '#f8fafc' : '#fff',
      }}
    />
  )
}
