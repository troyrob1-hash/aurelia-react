import SubCafeBar from '@/components/ui/SubCafePrompt'
import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLocations, cleanLocName } from '@/store/LocationContext'
import { useToast } from '@/components/ui/Toast'
import { useAuthStore } from '@/store/authStore'
import { db } from '@/lib/firebase'
import { doc, getDoc } from 'firebase/firestore'
import { readPnL, getPriorKey, getTrailingPeriodKeys, writePeriodClose, computeRevenue, computeOnsiteLabor, computeFoodCogs, computeTotalCogs, REV_SUBLINES } from '@/lib/pnl'
import { usePeriodStatus } from '@/hooks/usePeriodStatus'
import { usePnL, useLedgerEnrichedPnL, useMultiLocationPnL, useLedgerEnrichedMultiPnL, usePnLHistory } from '@/lib/usePnL'
import { usePeriod } from '@/store/PeriodContext'
import { ChevronDown, ChevronRight, RefreshCw, Download, ExternalLink } from 'lucide-react'
import {
  LineChart, Line as RLine, XAxis as RXAxis, YAxis as RYAxis,
  Tooltip as RTooltip, ResponsiveContainer as RResponsiveContainer,
  ReferenceLine as RReferenceLine,
} from 'recharts'
import styles from './Dashboard.module.css'
import WhyPanel from './components/WhyPanel'
import { buildPeriodDiff } from '@/lib/whyRules'
import { rollupPnL } from '@/lib/pnlRollup'

const DEFAULT_SCHEMA = [
  {
    id: 'gfs', label: 'Gross Food Sales', color: '#059669',
    lines: [
      { key: 'gfs_popup',    label: 'Popup',                 indent: 1, budgetKey: 'budget_gfs_popup' },
      { key: 'gfs_catering', label: 'Catering',              indent: 1, budgetKey: 'budget_gfs_catering' },
      { key: 'gfs_delivery', label: 'Delivery',              indent: 1, budgetKey: 'budget_gfs_delivery' },
      { key: 'gfs_retail',   label: 'Retail',                indent: 1, budgetKey: 'budget_gfs_retail' },
      { key: 'gfs_pantry',   label: 'Pantry',                indent: 1, budgetKey: 'budget_gfs_pantry' },
      { key: 'gfs_total',    label: 'Total Gross Food Sales', bold: true, budgetKey: 'budget_gfs' },
    ]
  },
  {
    id: 'revenue', label: 'Revenue', color: '#2563eb',
    lines: [
      // Popup revenue sub-lines
      { key: 'rev_popup_cogs',       label: 'Popup COGS',                       indent: 2, negative: true },
      { key: 'rev_popup_food_sales', label: 'Popup Gross Food Sales',           indent: 2 },
      { key: 'rev_popup_tax',        label: 'Popup Tax',                        indent: 2 },
      { key: 'rev_popup_pp_fee',     label: 'Popup PP Fee Revenue',             indent: 2 },
      // Catering revenue sub-lines
      { key: 'rev_catering_cogs',    label: 'Catering COGS',                    indent: 2, negative: true },
      { key: 'rev_catering_revenue', label: 'Catering Revenue',                 indent: 2 },
      { key: 'rev_catering_pp_fee',  label: 'Payment Processing Fee - Catering', indent: 2 },
      // Delivery
      { key: 'rev_delivery_cogs',    label: 'Delivery COGS',                    indent: 2, negative: true },
      // Retail
      { key: 'rev_retail_barista',   label: 'Retail Revenue - Barista',         indent: 2 },
      { key: 'rev_retail_cafeteria', label: 'Retail Revenue - Cafeteria',       indent: 2 },
      // Retail COGS (tax)
      { key: 'rev_retail_cogs_tax',  label: 'Retail COGS - Tax',               indent: 2, negative: true },
      // Customer Fees
      { key: 'rev_client_fees',      label: 'Popup Client Fees',                indent: 2, budgetKey: 'budget_rev_client_fees' },
      // Total
      { key: 'revenue_total',        label: 'Total Revenue',                    bold: true, budgetKey: 'budget_revenue',
        computeFn: p => computeRevenue(p)
      },
    ]
  },
  {
    id: 'cogs', label: 'COGS', color: '#dc2626',
    lines: [
      // Location Costs — Onsite Labor. Every field ONSITE_LABOR_FIELDS sums must have
      // a visible row, or the subtotal (computeOnsiteLabor) exceeds the shown rows.
      // GL 50410 is ONE line in Fooda's chart of accounts, holding BOTH salaried and
      // hourly wages. The fields stay separate (different writers: salary JE vs Café
      // import) — only the DISPLAY combines them; computeOnsiteLabor still sums both.
      { key: 'cogs_labor_salaries',  label: 'Onsite Labor (Fooda) Salaries and Wages', indent: 2, drillTo: '/labor', budgetKey: 'budget_cogs_labor_salaries',
        computeFn: p => (p.cogs_labor_salaries || 0) + (p.cogs_onsite_labor_hourly || 0) },
      { key: 'cogs_labor_401k',      label: 'Onsite Labor 401k',               indent: 2, drillTo: '/labor', budgetKey: 'budget_cogs_labor_401k' },
      { key: 'cogs_labor_benefits',  label: 'Onsite Labor Benefits',            indent: 2, drillTo: '/labor', budgetKey: 'budget_cogs_labor_benefits' },
      { key: 'cogs_labor_taxes',     label: 'Onsite Labor Taxes',               indent: 2, drillTo: '/labor', budgetKey: 'budget_cogs_labor_taxes' },
      { key: 'cogs_labor_bonus',     label: 'Onsite Bonus',                     indent: 2, drillTo: '/labor', budgetKey: 'budget_cogs_labor_bonus' },
      { key: 'cogs_3rd_party',       label: '3rd Party Labor',                  indent: 2, drillTo: '/labor' },  // GL 50420
      { key: '_labor_subtotal',      label: 'Total Onsite Labor',               bold: true, indent: 1, budgetKey: 'budget_labor',
        computeFn: p => computeOnsiteLabor(p)
      },
      // Location Costs — Equipment & Consumables
      { key: 'cogs_cleaning',        label: 'Cleaning Supplies & Chemicals',    indent: 2, budgetKey: 'budget_cogs_cleaning' },
      { key: 'cogs_equipment',       label: 'Onsite Equipment',                 indent: 2, budgetKey: 'budget_cogs_equipment' },
      { key: 'cogs_ec_barista',      label: 'Equipment and Consumables - Barista', indent: 2, budgetKey: 'budget_cogs_ec_barista' },
      { key: 'cogs_paper',           label: 'Paper Products & Consumables',     indent: 2, budgetKey: 'budget_cogs_paper' },
      { key: 'cogs_supplies',        label: 'Onsite Supplies',                  indent: 2, budgetKey: 'budget_cogs_supplies' },
      { key: 'cogs_uniforms',        label: 'Onsite Uniforms',                  indent: 2, budgetKey: 'budget_cogs_uniforms' },
      { key: '_ec_subtotal',         label: 'Total Onsite Equipment and Consumables', bold: true, indent: 1,
        computeFn: p => (p.cogs_cleaning||0) + (p.cogs_equipment||0) + (p.cogs_ec_barista||0)
                      + (p.cogs_paper||0) + (p.cogs_supplies||0) + (p.cogs_uniforms||0)
      },
      // Location Costs — Maintenance & Other
      { key: 'cogs_maintenance',     label: 'Onsite Other',                     indent: 1, budgetKey: 'budget_cogs_maintenance' },
      { key: 'cogs_shrinkage',      label: 'Shrinkage Loss',                   indent: 1 },
      // Payment Processing
      { key: 'cogs_payment_processing', label: 'Bank Charges, Merchant Fees',   indent: 1, budgetKey: 'budget_cogs_payment_processing' },
      // Retail COGS
      { key: 'cogs_retail_barista',  label: 'Retail COGS - Barista',            indent: 2, budgetKey: 'budget_cogs_retail_barista' },
      { key: 'cogs_retail_cafeteria', label: 'Retail COGS - Cafeteria',         indent: 2, budgetKey: 'budget_cogs_retail_cafeteria' },
      { key: 'cogs_retail_managed',  label: 'Retail COGS - Managed Service Cost', indent: 2, budgetKey: 'budget_cogs_retail_managed' },
      { key: '_retail_cogs_subtotal', label: 'Total Retail COGS',               bold: true, indent: 1, budgetKey: 'budget_cogs_retail',
        computeFn: p => (p.cogs_retail_barista||0) + (p.cogs_retail_cafeteria||0) + (p.cogs_retail_managed||0)
      },
      // Inventory and Purchases are data sources, not P&L line items.
      // Their values feed into the COGS categories above via GL coding.
      // cogs_inventory and cogs_purchases still included in Total COGS
      // computation for backward compatibility until GL categorization
      // is fully implemented in Purchasing and Inventory tabs.
      // Total COGS
      { key: '_total_cogs',          label: 'Total COGS',                       bold: true, budgetKey: 'budget_cogs',
        // Shared canonical roll-up (pnl.js) — the Total COGS KPI card reads the SAME
        // helper, so the headline number and this line can never disagree.
        computeFn: p => computeTotalCogs(p),
      },
      // LAYER 2 — food-cost ratio (COGS % of total GFS), shown like the other "% of GFS" lines.
      // Carries the estimate flag (estFn) when a count is missing so it never reads as a true COGS%.
      { key: '_pct_cogs_sales', label: 'COGS % of Sales', pct: true, indent: 1,
        computeFn: p => { const c = computeCogsPct(p); return c.pct != null ? c.pct / 100 : null },
        estFn: p => computeCogsPct(p).isEstimate },
    ]
  },
  {
    id: 'gp', label: 'Gross Profit', color: '#059669',
    lines: [
      { key: '_gross_profit', label: 'Gross Profit', bold: true, highlight: true,
        computeFn: p => {
          // rev_* sub-lines are authoritative; revenue_total is a legacy fallback only.
          const revenue = computeRevenue(p)
          const labor = computeOnsiteLabor(p)
          const ec    = (p.cogs_cleaning||0) + (p.cogs_equipment||0) + (p.cogs_ec_barista||0)
                      + (p.cogs_paper||0) + (p.cogs_supplies||0) + (p.cogs_uniforms||0)
          const retail = (p.cogs_retail_barista||0) + (p.cogs_retail_cafeteria||0) + (p.cogs_retail_managed||0)
          const cogs  = labor + ec + (p.cogs_maintenance||0) + (p.cogs_payment_processing||0)
                      + retail + computeFoodCogs(p)
          return revenue - cogs
        }
      },
    ]
  },
  {
    id: 'expenses', label: 'Expenses (General and Other)', color: '#d97706',
    lines: [
      { key: 'exp_office_supplies',  label: 'Office Supplies & Equipment',      indent: 1, budgetKey: 'budget_exp_office_supplies' },
      { key: 'exp_mktg_cashier',     label: 'Cashier Discounts',                indent: 2, budgetKey: 'budget_exp_mktg_cashier' },
      { key: 'exp_mktg_coupons',     label: 'Coupons',                          indent: 2, budgetKey: 'budget_exp_mktg_coupons' },
      { key: 'exp_mktg_marketing',   label: 'Marketing',                        indent: 2, budgetKey: 'budget_exp_mktg_marketing' },
      { key: 'exp_mktg_other',       label: 'Other Marketing and Advertising',  indent: 2, budgetKey: 'budget_exp_mktg_other' },
      { key: '_mktg_subtotal',       label: 'Total Marketing & Advertising',    bold: true, indent: 1,
        computeFn: p => (p.exp_mktg_cashier||0) + (p.exp_mktg_coupons||0) + (p.exp_mktg_marketing||0) + (p.exp_mktg_other||0)
      },
      { key: 'exp_technology',       label: 'Technology Services',              indent: 1, budgetKey: 'budget_exp_technology' },
      { key: 'exp_travel',           label: 'Travel and Entertainment',         indent: 1, budgetKey: 'budget_exp_travel' },
      { key: 'exp_professional',     label: 'Professional Fees',                indent: 1, budgetKey: 'budget_exp_professional' },
      { key: 'exp_facilities',       label: 'Facilities',                       indent: 1, budgetKey: 'budget_exp_facilities' },
      { key: 'exp_licenses',         label: 'Licenses, Permits and Fines',      indent: 1, budgetKey: 'budget_exp_licenses' },
      { key: 'exp_other',            label: 'Other Expenses',                   indent: 1, budgetKey: 'budget_exp_other' },
      { key: 'exp_comp_benefits',    label: 'Compensation & Benefits',          indent: 1 },
      { key: '_total_exp',           label: 'Total Expenses',                   bold: true, budgetKey: 'budget_expenses',
        computeFn: p => (p.exp_office_supplies||0) + (p.exp_mktg_cashier||0) + (p.exp_mktg_coupons||0)
                      + (p.exp_mktg_marketing||0) + (p.exp_mktg_other||0) + (p.exp_technology||0)
                      + (p.exp_travel||0) + (p.exp_professional||0) + (p.exp_facilities||0)
                      + (p.exp_licenses||0) + (p.exp_other||0) + (p.exp_comp_benefits||0)
      },
    ]
  },
  {
    id: 'ebitda', label: 'EBITDA', color: '#059669',
    lines: [
      { key: '_ebitda', label: 'EBITDA', bold: true, highlight: true, budgetKey: 'budget_ebitda',
        computeFn: p => {
          const revenue = computeRevenue(p)
          const labor = computeOnsiteLabor(p)
          const ec    = (p.cogs_cleaning||0) + (p.cogs_equipment||0) + (p.cogs_ec_barista||0)
                      + (p.cogs_paper||0) + (p.cogs_supplies||0) + (p.cogs_uniforms||0)
          const retail = (p.cogs_retail_barista||0) + (p.cogs_retail_cafeteria||0) + (p.cogs_retail_managed||0)
          const cogs  = labor + ec + (p.cogs_maintenance||0) + (p.cogs_payment_processing||0)
                      + retail + computeFoodCogs(p)
          const gp    = revenue - cogs
          const exp   = (p.exp_office_supplies||0) + (p.exp_mktg_cashier||0) + (p.exp_mktg_coupons||0)
                      + (p.exp_mktg_marketing||0) + (p.exp_mktg_other||0) + (p.exp_technology||0)
                      + (p.exp_travel||0) + (p.exp_professional||0) + (p.exp_facilities||0)
                      + (p.exp_licenses||0) + (p.exp_other||0) + (p.exp_comp_benefits||0)
          return gp - exp
        }
      },
      { key: '_pct_ebitda_gfs', label: 'EBITDA % of GFS', pct: true, indent: 1,
        computeFn: p => {
          const revenue = computeRevenue(p)
          const labor = computeOnsiteLabor(p)
          const ec    = (p.cogs_cleaning||0) + (p.cogs_equipment||0) + (p.cogs_ec_barista||0)
                      + (p.cogs_paper||0) + (p.cogs_supplies||0) + (p.cogs_uniforms||0)
          const retail = (p.cogs_retail_barista||0) + (p.cogs_retail_cafeteria||0) + (p.cogs_retail_managed||0)
          const cogs  = labor + ec + (p.cogs_maintenance||0) + (p.cogs_payment_processing||0)
                      + retail + computeFoodCogs(p)
          const gp    = revenue - cogs
          const exp   = (p.exp_office_supplies||0) + (p.exp_mktg_cashier||0) + (p.exp_mktg_coupons||0)
                      + (p.exp_mktg_marketing||0) + (p.exp_mktg_other||0) + (p.exp_technology||0)
                      + (p.exp_travel||0) + (p.exp_professional||0) + (p.exp_facilities||0)
                      + (p.exp_licenses||0) + (p.exp_other||0) + (p.exp_comp_benefits||0)
          const ebitda = gp - exp
          return (p.gfs_total||0) > 0 ? ebitda / (p.gfs_total||0) : null
        }
      },
    ]
  },
]

const SOURCES = [
  { label: 'Sales',      key: 'gfs_total',           path: '/sales'      },
  { label: 'Labor',      key: 'cogs_labor_salaries',  path: '/labor'      },
  { label: 'Purchasing', key: 'cogs_purchases',        path: '/purchasing' },
  { label: 'Inventory',  key: 'closingValue',          path: '/inventory'  },
]

const fmt$ = v => {
  if (v === null || v === undefined) return '—'
  if (v === 0) return '$0.00'
  const abs = Math.abs(v)
  const s   = '$' + abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return v < 0 ? `(${s})` : s
}
const fmtPct   = v => v != null ? (v * 100).toFixed(1) + '%' : '—'
const varColor = v => v == null ? undefined : v >= 0 ? '#059669' : '#dc2626'

// "Updated X ago" formatter for the live indicator pill
function formatAgo(date) {
  if (!date) return ''
  const sec = Math.floor((Date.now() - date.getTime()) / 1000)
  if (sec < 5)    return 'just now'
  if (sec < 60)   return `${sec}s ago`
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`
  if (sec < 86400)return `${Math.floor(sec / 3600)}h ago`
  return `${Math.floor(sec / 86400)}d ago`
}

// Compute EBITDA from a raw pnl data object
function computeEBITDA(p) {
  const rev     = computeRevenue(p)
  const labor   = computeOnsiteLabor(p)
  const payproc = (p.cogs_payment_processing||0)   // real merchant-fee cost (GL 61020), not a 1.8%-of-GFS estimate
  const gm      = rev - (labor + computeFoodCogs(p) + payproc)
  return gm - (p.exp_comp_benefits||0)
}

function computePrimeCost(p) {
  const rev   = computeRevenue(p)
  const labor = computeOnsiteLabor(p) + (p.exp_comp_benefits||0)
  const cogs  = computeFoodCogs(p)
  return rev > 0 ? (labor + cogs) / rev : null
}

// COGS % of SALES — the standard food-cost efficiency ratio (shared by all three layers:
// the KPI card, the P&L line annotation, and the drill-down).
//   COGS $  = computeFoodCogs(p) = max(0, inventory delta + purchases)  (the single
//             canonical food-COGS roll-up; cogs_inventory is the pure opening−closing
//             delta, cogs_purchases the hardened invoice sum, added once). CF-auth closing where set.
//   ratio   = COGS $ ÷ gfs_total  (inventory COGS ÷ TOTAL Gross Food Sales — the food-cost %
//             operators actually use; 28–35% is healthy for an inventory-driven café).
// This REPLACES the old "÷ retail sales" denominator, which paired the whole café's inventory
// COGS with the retail LINE alone and produced >100% nonsense (Cafe_AZ: 6,599/3,524 = 187%).
// NOTE: on popup-heavy sites total GFS includes revenue-share popup sales that carry NO Fooda
// inventory COGS (the popup payout is booked separately as rev_popup_cogs), so this ratio reads
// LOW there — correctly (popup is asset-light), not broken.
// HONESTY GUARD: a TRUE COGS only when BOTH opening AND closing counts exist. If either is
// missing, the inventory delta is absent and COGS collapses toward ~purchases (overstated) —
// the ratio is still returned, but `isEstimate` is true so callers can flag it and never pass
// it off as a real food-cost %. Sales = 0 → pct null (no divide-by-zero).
export function computeCogsPct(p) {
  // Read the canonical count snapshots the client writes (openingValue/closingValue);
  // fall back to the legacy inv_opening/inv_closing that writeInventoryPnL emits. The
  // old code read ONLY inv_* — absent on client-written docs (e.g. Cafe_AZ) — so the
  // drill-down showed Opening/Closing $0 (breakdown didn't reconcile) and the estimate
  // flag falsely reported "no opening count". Display + estimate-flag only; the COGS
  // numerator is computeFoodCogs (cogs_inventory/cogs_purchases), untouched.
  const opening   = Number(p?.openingValue ?? p?.inv_opening ?? 0) || 0
  const purchases = p?.cogs_purchases || 0
  const closing   = Number(p?.closingValue ?? p?.inv_closing ?? 0) || 0
  const cogs      = computeFoodCogs(p)
  const sales     = p?.gfs_total || 0
  const hasClosing = !!p?.inventoryCountedAt || closing > 0
  const hasOpening = opening > 0
  const isEstimate = !(hasClosing && hasOpening)
  return {
    opening, purchases, closing, cogs, sales,
    pct: sales > 0 ? (cogs / sales) * 100 : null,
    hasOpening, hasClosing, isEstimate,
    flagReason: !isEstimate ? null : !hasClosing ? 'no closing count' : 'no opening count',
  }
}

// Apply a scenario to a baseline pnl object. Returns a NEW object with the
// same shape as the input — every consumer can read it like a real pnl.
//
// scenario: { revenueDelta, laborDelta, foodCostDelta }
//   revenueDelta: percent (-30 to +30) — scales GFS, revenue, and the
//                 payment-processing COST (cogs_payment_processing), which now
//                 scales with revenue directly (it is no longer GFS-derived)
//   laborDelta:   percentage POINTS (-5 to +5) added to current labor %.
//                 Recomputes onsite + 3rd party labor proportionally.
//   foodCostDelta: percentage POINTS added to current food cost %.
//                  Recomputes inventory + purchases proportionally.
//
// All adjustments preserve the relative mix of sub-lines so we don't
// arbitrarily reweight the underlying components.
function applyScenario(baselinePnl, scenario) {
  if (!scenario || (scenario.revenueDelta === 0 && scenario.laborDelta === 0 && scenario.foodCostDelta === 0)) {
    return baselinePnl
  }
  const out = { ...baselinePnl }

  // 1. Revenue scaling
  const revScale = 1 + (scenario.revenueDelta / 100)
  if (scenario.revenueDelta !== 0) {
    out.gfs_total          = (baselinePnl.gfs_total          || 0) * revScale
    out.gfs_retail         = (baselinePnl.gfs_retail         || 0) * revScale
    out.gfs_catering       = (baselinePnl.gfs_catering       || 0) * revScale
    out.gfs_popup          = (baselinePnl.gfs_popup          || 0) * revScale
    // Scale the rev_* SUB-LINES — computeRevenue sums these, so scaling the stored
    // revenue_total alone would no longer move the number any reader sees. Keep
    // revenue_total scaled too, as the legacy fallback.
    for (const k of REV_SUBLINES) out[k] = (baselinePnl[k] || 0) * revScale
    out.revenue_total      = (baselinePnl.revenue_total      || 0) * revScale
    out.revenue_commission = (baselinePnl.revenue_commission || 0) * revScale
    // Payment processing is now a real cost line (not GFS-derived), so scale it
    // explicitly with revenue instead of letting it fall out of GFS scaling.
    out.cogs_payment_processing = (baselinePnl.cogs_payment_processing || 0) * revScale
  }

  // 2. Labor adjustment (in percentage points of GFS)
  // Current labor = onsite + 3rd party. Compute current labor%, add the
  // delta, find the new total dollar amount, then scale both sub-lines.
  if (scenario.laborDelta !== 0) {
    const gfsForCalc = out.gfs_total || baselinePnl.gfs_total || 0
    const currentLabor = computeOnsiteLabor(baselinePnl)
    if (gfsForCalc > 0 && currentLabor > 0) {
      const currentLaborPct = currentLabor / gfsForCalc
      const newLaborPct = currentLaborPct + (scenario.laborDelta / 100)
      const newLabor = Math.max(0, gfsForCalc * newLaborPct)
      const scale = currentLabor > 0 ? newLabor / currentLabor : 1
      out.cogs_onsite_labor        = (baselinePnl.cogs_onsite_labor        || 0) * scale
      out.cogs_onsite_labor_hourly = (baselinePnl.cogs_onsite_labor_hourly || 0) * scale
      out.cogs_3rd_party           = (baselinePnl.cogs_3rd_party           || 0) * scale
    }
  }

  // 3. Food cost adjustment (in percentage points of revenue)
  // Current food cost = inventory + purchases. Same approach.
  if (scenario.foodCostDelta !== 0) {
    const revForCalc = computeRevenue(out) || computeRevenue(baselinePnl)
    const currentFood = computeFoodCogs(baselinePnl)
    if (revForCalc > 0 && currentFood > 0) {
      const currentFoodPct = currentFood / revForCalc
      const newFoodPct = currentFoodPct + (scenario.foodCostDelta / 100)
      const newFood = Math.max(0, revForCalc * newFoodPct)
      const scale = currentFood > 0 ? newFood / currentFood : 1
      out.cogs_inventory = (baselinePnl.cogs_inventory || 0) * scale
      out.cogs_purchases = (baselinePnl.cogs_purchases || 0) * scale
    }
  }

  return out
}

// Budget pacing — how far through the period are we (0–1)
function getPeriodPacing(periodKey) {
  const parts = periodKey.match(/(\d+)-P(\d+)-W(\d+)/)
  if (!parts) return null
  const w = Number(parts[3])
  return Math.min(w / 4, 1) // assume 4 weeks per period
}

export default function Dashboard() {
  const toast    = useToast()
  const navigate = useNavigate()
  const { user } = useAuthStore()
  const isDirector = /^(admin|director)$/i.test(user?.role || '')
  const orgId    = user?.tenantId
  const { selectedLocation, visibleLocations, getSubCafes, isParentLocation, getParentName } = useLocations()
  const { periodKey } = usePeriod()

  const [locationData, setLocationData] = useState([]) // for ranking table
  const [schema,       setSchema]       = useState(DEFAULT_SCHEMA)
  const [collapsed,    setCollapsed]    = useState({})
  const [refreshing,   setRefreshing]   = useState(false)
  const [whyLine,      setWhyLine]      = useState(null)  // {line, actual, budget, prior}
  const [showCogsDetail, setShowCogsDetail] = useState(false)  // COGS %-of-sales drill-down

  // ── Scenario scratchpad state ──
  // Three sliders that produce a derived pnl for what-if modeling.
  // All deltas are 0 by default (= identity, no scenario applied).
  const [scenarioOpen,    setScenarioOpen]    = useState(false)
  const [revenueDelta,    setRevenueDelta]    = useState(0)   // -30 to +30 (percent)
  const [laborDelta,      setLaborDelta]      = useState(0)   // -5 to +5 (percentage points)
  const [foodCostDelta,   setFoodCostDelta]   = useState(0)   // -5 to +5 (percentage points)
  const [applyToTable,    setApplyToTable]    = useState(false)
  function resetScenario() {
    setRevenueDelta(0); setLaborDelta(0); setFoodCostDelta(0)
  }

  const location  = selectedLocation === 'all' ? null : selectedLocation
  const isAll     = selectedLocation === 'all'
  const locNames  = visibleLocations.map(l => l.name)
  const priorKey  = getPriorKey(periodKey)

  // Period close status
  const closeStatus = usePeriodStatus(location, periodKey)
  const isClosed = closeStatus.periodStatus === 'closed'

  async function handleClosePeriod() {
    if (!location || !periodKey) return
    const actor = user?.name || user?.email || 'unknown'
    const confirmMsg = `Close ${periodKey} for ${cleanLocName(location)}?\n\nThis will lock all source data for this period. You can reopen later if needed.`
    if (!window.confirm(confirmMsg)) return
    try {
      await writePeriodClose(location, periodKey, { status: 'closed', actor })
      toast.success(`Period ${periodKey} closed`)
      window.location.reload()
    } catch (err) {
      toast.error('Failed to close period: ' + (err.message || 'unknown'))
    }
  }

  async function handleReopenPeriod() {
    if (!location || !periodKey) return
    const actor = user?.name || user?.email || 'unknown'
    const reason = window.prompt('Reason for reopening this period:')
    if (!reason || !reason.trim()) return
    try {
      await writePeriodClose(location, periodKey, { status: 'reopened', actor, reason: reason.trim() })
      toast.success(`Period ${periodKey} reopened`)
      window.location.reload()
    } catch (err) {
      toast.error('Failed to reopen period: ' + (err.message || 'unknown'))
    }
  }

  // Live subscriptions for current + prior period, single or multi location.
  // Two of each get created but only one pair is actually "active" at a time
  // based on isAll — the unused pair subscribes to an empty set and returns
  // stable empty data with zero Firestore cost. React hooks must be called
  // unconditionally so we pass the no-op inputs rather than conditionally
  // skipping the hook call.
  const singleCurrent = useLedgerEnrichedPnL(!isAll ? location : null, !isAll ? periodKey : null)
  const singlePrior   = useLedgerEnrichedPnL(!isAll ? location : null, !isAll ? priorKey  : null)
  const multiCurrent  = useLedgerEnrichedMultiPnL(isAll ? locNames : [], isAll ? periodKey : null)
  const multiPrior    = useLedgerEnrichedMultiPnL(isAll ? locNames : [], isAll ? priorKey  : null)

  // Trailing 12 periods of historical data for KPI sparklines and trend chart.
  // Loaded once per (locations, periodKey) pair. Not a live subscription —
  // historical periods don't change.
  const trailingKeys = getTrailingPeriodKeys(periodKey, 12)
  const historyLocations = isAll ? locNames : (location ? [location] : [])
  const { byPeriod: history, loading: historyLoading } = usePnLHistory(historyLocations, trailingKeys)

  const pnl       = isAll ? multiCurrent.data : singleCurrent.data
  const priorPnl  = isAll ? multiPrior.data   : singlePrior.data
  const loading   = isAll ? multiCurrent.loading : singleCurrent.loading
  const lastUpdated = isAll
    ? (multiCurrent.lastUpdated || null)
    : (singleCurrent.lastUpdated || null)

  // Schema is still a one-shot read — it rarely changes and doesn't need
  // a live subscription. Loaded once per org + period change.
  // Schema is fixed to DEFAULT_SCHEMA (Enterprise P&L structure).
  // Budget uploads populate the Budget column via field keys but don't
  // override the P&L layout. Dynamic schema from budgetSchema disabled
  // until field-key mapping layer is built post-pilot.
  // useEffect(() => {
  //   (async () => {
  //     try {
  //       const schemaSnap = await getDoc(doc(db, 'tenants', orgId, 'config', 'budgetSchema'))
  //       if (schemaSnap.exists() && schemaSnap.data().sections?.length) {
  //         setSchema(schemaSnap.data().sections)
  //       }
  //     } catch {/* fall back to DEFAULT_SCHEMA */}
  //   })()
  // }, [orgId])

  // Location ranking for the All Locations view. Still uses one-shot reads
  // because this is a secondary panel that doesn't need to be live. Will
  // upgrade to live in a future pass if useful.
  useEffect(() => {
    if (!isAll || locNames.length === 0) { setLocationData([]); return }
    let cancelled = false
    ;(async () => {
      const locResults = await Promise.all(
        locNames.map(async name => {
          const d = await readPnL(name, periodKey).catch(() => ({}))
          return {
            name,
            gfs:    d.gfs_total || 0,
            ebitda: computeEBITDA(d),
            ebitdaPct: d.gfs_total > 0 ? computeEBITDA(d) / d.gfs_total : null,
          }
        })
      )
      if (cancelled) return
      setLocationData(locResults.filter(l => l.gfs > 0).sort((a, b) => b.ebitda - a.ebitda))
    })()
    return () => { cancelled = true }
  }, [isAll, periodKey, locNames.join('|')])

  // Manual refresh kept as a visual affordance. Subscriptions already keep
  // data fresh; this just re-runs the secondary (non-live) queries.
  async function refresh() {
    setRefreshing(true)
    try {
      // Schema reload disabled — using fixed DEFAULT_SCHEMA
      // const schemaSnap = await getDoc(doc(db, 'tenants', orgId, 'config', 'budgetSchema'))
      // if (schemaSnap.exists() && schemaSnap.data().sections?.length) {
      //   setSchema(schemaSnap.data().sections)
      // }
    } catch { toast.error('Failed to refresh.') }
    setRefreshing(false)
  }
  function toggle(id)      { setCollapsed(p => ({ ...p, [id]: !p[id] })) }

  function resolveVal(line, data) {
    if (line.computeFn) return line.computeFn(data)
    return data[line.key] ?? null
  }

  async function exportCSV(format = 'csv') {
    const locLabel = location ? cleanLocName(location) : 'All Locations'
    const rows = [
      ['P&L Report — ' + locLabel + ' — ' + periodKey],
      [''],
      ['Line Item', 'Actual', 'Budget', 'Variance', 'Prior Period'],
    ]
    schema.forEach(section => {
      rows.push([section.label.toUpperCase(), '', '', '', ''])
      section.lines.forEach(line => {
        if (line.pct) return
        const actual   = resolveVal(line, pnl)
        const budget   = line.budgetKey ? (pnl[line.budgetKey] ?? null) : (pnl['budget_' + line.key] ?? null)
        const prior    = resolveVal(line, priorPnl)
        const variance = actual != null && budget != null ? actual - budget : null
        rows.push([line.label, actual?.toFixed(2)||'', budget?.toFixed(2)||'', variance?.toFixed(2)||'', prior?.toFixed(2)||''])
      })
    })
    if (format === 'xlsx') {
      try {
        const XLSX = await import('xlsx')
        const wb = XLSX.utils.book_new()
        const ws = XLSX.utils.aoa_to_sheet(rows)
        ws['!cols'] = [{ wch: 30 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 14 }]
        XLSX.utils.book_append_sheet(wb, ws, 'P&L')
        XLSX.writeFile(wb, 'pnl-' + (location ? cleanLocName(location).replace(/[^a-zA-Z0-9]/g, '_') : 'all') + '-' + periodKey + '.xlsx')
      } catch (err) { console.error('Excel export failed:', err) }
      return
    }
    const csv  = rows.map(r => r.map(v => '"' + v + '"').join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url  = URL.createObjectURL(blob)
    Object.assign(document.createElement('a'), { href: url, download: 'pnl-' + (location ? cleanLocName(location).replace(/[^a-zA-Z0-9]/g, '_') : 'all') + '-' + periodKey + '.csv' }).click()
    URL.revokeObjectURL(url)
  }

  // ── Derived values ───────────────────────────────────────────
  const gfs          = pnl.gfs_total || 0
  const revenue      = computeRevenue(pnl)
  const labor        = computeOnsiteLabor(pnl)
  const payproc      = pnl.cogs_payment_processing || 0   // real merchant-fee cost, not 1.8% of GFS
  const totalCOGS    = labor + computeFoodCogs(pnl) + payproc   // margin/EBITDA basis (labor+food+payproc); NOT the P&L Total COGS line
  const totalCogsLine = computeTotalCogs(pnl)                    // the P&L "Total COGS" line ($6,665 = +ec/maint/retail) — the KPI card value
  const grossMargin  = revenue - totalCOGS
  const ebitda       = grossMargin - (pnl.exp_comp_benefits||0)
  const primeCost    = computePrimeCost(pnl)
  const budgetGFS    = pnl.budget_gfs    || 0
  const budgetEBITDA = pnl.budget_ebitda || 0
  const varGFS       = budgetGFS    ? gfs    - budgetGFS    : null
  const varEBITDA    = budgetEBITDA ? ebitda - budgetEBITDA : null

  // COGS % of sales — see computeCogsPct. Shared by the KPI card, the P&L annotation,
  // and the drill-down below.
  const cr = computeCogsPct(pnl)

  // Prior period
  const priorGFS    = priorPnl.gfs_total || 0
  const priorRev    = computeRevenue(priorPnl)
  const priorLabor  = computeOnsiteLabor(priorPnl)
  const priorPayp   = priorPnl.cogs_payment_processing || 0
  const priorCOGS   = priorLabor + computeFoodCogs(priorPnl) + priorPayp
  const priorTotalCogsLine = computeTotalCogs(priorPnl)   // same basis as totalCogsLine, for the KPI delta
  const priorEBITDA = (priorRev - priorCOGS) - (priorPnl.exp_comp_benefits||0)

  // Budget pacing
  const pacing      = getPeriodPacing(periodKey)
  const pacingGFS   = budgetGFS && pacing ? budgetGFS * pacing : null
  const onPace      = pacingGFS ? gfs >= pacingGFS : null

  // Prime cost is shown as a plain metric + trend — no verdict against an invented
  // "target %". Judge it against your own budget and prior weeks, not a benchmark
  // nobody at Fooda set.

  // Scenario derived values — recomputed whenever sliders change
  const scenario = { revenueDelta, laborDelta, foodCostDelta }
  const scenarioActive = revenueDelta !== 0 || laborDelta !== 0 || foodCostDelta !== 0
  const scenarioPnl = scenarioActive ? applyScenario(pnl, scenario) : pnl
  const scenGfs     = scenarioPnl.gfs_total || 0
  const scenRev     = computeRevenue(scenarioPnl)
  const scenLabor   = computeOnsiteLabor(scenarioPnl)
  const scenPayp    = scenarioPnl.cogs_payment_processing || 0
  const scenCogs    = scenLabor + computeFoodCogs(scenarioPnl) + scenPayp
  const scenGm      = scenRev - scenCogs
  const scenEbitda  = scenGm - (scenarioPnl.exp_comp_benefits || 0)
  const scenPrime   = computePrimeCost(scenarioPnl)   // canonical (the old inline form double-counted labor)
  const scenLaborPct = scenGfs > 0 ? scenLabor / scenGfs : null

  // EBITDA delta vs baseline — the headline output of the scratchpad
  const scenarioEbitdaDelta = scenarioActive ? scenEbitda - ebitda : 0


  // ── Spark series for KPI strip ───────────────────────────────
  // Build 5 arrays of 12 values each, one per metric, from history.
  // Each entry aligned to the trailingKeys order (oldest first, newest last).
  const sparkSeries = (() => {
    const gfsArr     = []
    const revArr     = []
    const ebitdaArr  = []
    const primeArr   = []
    const laborPctArr = []
    const cogsArr    = []
    trailingKeys.forEach(k => {
      const p = history[k] || {}
      const g = p.gfs_total || 0
      const r = computeRevenue(p)
      const l = computeOnsiteLabor(p)
      // Use the shared helpers so the sparkline matches the KPI cards exactly:
      // real payproc (cogs_payment_processing), and no labor double-count (the old
      // inline `l + cogsT - pp` expanded to 2·labor + food).
      const eb = computeEBITDA(p)
      const pc = computePrimeCost(p)
      const lp = g > 0 ? (l / g) : null
      gfsArr.push(g)
      revArr.push(r)
      ebitdaArr.push(eb)
      primeArr.push(pc != null ? pc * 100 : null)
      laborPctArr.push(lp != null ? lp * 100 : null)
      cogsArr.push(computeTotalCogs(p))   // per-period Total COGS $ (same canonical roll-up as the card)
    })
    return { gfs: gfsArr, revenue: revArr, ebitda: ebitdaArr, primeCost: primeArr, laborPct: laborPctArr, cogs: cogsArr }
  })()

  // Delta helpers for the 5 KPI cards — compared to the prior period value.
  const deltaPct = (cur, prev) => {
    if (prev == null || prev === 0 || cur == null) return null
    return ((cur - prev) / Math.abs(prev)) * 100
  }
  const laborPctNow   = gfs > 0 ? (labor / gfs) * 100 : null
  const laborPctPrior = priorGFS > 0 ? (priorLabor / priorGFS) * 100 : null
  const laborPctDelta = laborPctNow != null && laborPctPrior != null ? laborPctNow - laborPctPrior : null

  const gfsDelta      = deltaPct(gfs, priorGFS)
  const revDelta      = deltaPct(revenue, priorRev)
  const ebitdaDelta   = ebitda != null && priorEBITDA != null ? ebitda - priorEBITDA : null
  // Total COGS $ delta vs prior — lower is better (down = green), like the Labor% card.
  const cogsDelta     = priorTotalCogsLine > 0 ? totalCogsLine - priorTotalCogsLine : null

  // Mini inline SVG sparkline — hand-rolled, no recharts for this tiny thing.
  // data: array of numbers (nulls allowed), color: stroke color, height: px.
  function Sparkline({ data, color, height = 26 }) {
    const valid = data.filter(v => v != null && !isNaN(v) && v !== 0)
    // Don't render a chart with too few real points — it ends up as a
    // misleading zigzag between min and max. Empty placeholder instead.
    if (valid.length < 3) return <div style={{ height }} />
    const min = Math.min(...valid)
    const max = Math.max(...valid)
    const range = max - min
    // If every value is identical, the "chart" is a flat line. Skip.
    if (range === 0) return <div style={{ height }} />
    const W = 100
    const H = 22
    const xStep = W / (data.length - 1)
    const points = data.map((v, i) => {
      if (v == null || isNaN(v)) return null
      const x = i * xStep
      const y = H - ((v - min) / range) * H
      return `${x.toFixed(1)},${y.toFixed(1)}`
    }).filter(Boolean).join(' ')
    return (
      <svg width="100%" height={height} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ display: 'block' }}>
        <polyline
          points={points}
          fill="none"
          stroke={color}
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    )
  }

  // Anomaly detection for a P&L line. Walks the trailing 12 periods of
  // history, computes mean + stddev for that line, and flags current as
  // anomalous if it's more than 2 stddevs from mean OR (when budget exists)
  // the variance-to-budget exceeds 15 percent.
  //
  // Returns { isAnomaly, reason, severity: 'warn' | 'alert' } or null.
  function detectAnomaly(line, currentValue, budgetValue) {
    if (line.pct || line.key?.startsWith('_pct')) return null
    if (currentValue == null || currentValue === 0) return null

    // 1. Budget variance check — the easier and more obvious signal
    if (budgetValue != null && budgetValue !== 0) {
      const variancePct = Math.abs((currentValue - budgetValue) / budgetValue)
      if (variancePct > 0.15) {
        return {
          isAnomaly: true,
          reason: `${Math.round(variancePct * 100)}% vs budget`,
          severity: variancePct > 0.30 ? 'alert' : 'warn',
        }
      }
    }

    // 2. Statistical outlier check — needs at least 4 historical points
    const historicalValues = trailingKeys
      .slice(0, -1)  // exclude current period
      .map(k => {
        const p = history[k] || {}
        return line.computeFn ? line.computeFn(p) : p[line.key]
      })
      .filter(v => v != null && !isNaN(v) && v !== 0)

    if (historicalValues.length < 4) return null

    const mean = historicalValues.reduce((a, b) => a + b, 0) / historicalValues.length
    const variance = historicalValues.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / historicalValues.length
    const stddev = Math.sqrt(variance)
    if (stddev === 0) return null

    const zScore = Math.abs((currentValue - mean) / stddev)
    if (zScore > 2) {
      return {
        isAnomaly: true,
        reason: `${zScore.toFixed(1)}σ from trailing mean`,
        severity: zScore > 3 ? 'alert' : 'warn',
      }
    }
    return null
  }

  // Projected close — takes an actual value for an in-progress period and
  // projects what it will be at period close based on pacing. Returns null
  // if we can't meaningfully project (no pacing signal, or period already done).
  const periodPacing = getPeriodPacing(periodKey)
  function projectedClose(actualValue) {
    if (actualValue == null || actualValue === 0) return null
    if (periodPacing == null || periodPacing <= 0) return null
    if (periodPacing >= 1.0) return null  // period is done, actual is final
    return actualValue / periodPacing
  }





  return (
    <div className={styles.page}>

      {/* ── Header ── */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '0 0 20px', marginBottom: 20,
        borderBottom: '0.5px solid #e5e7eb',
      }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: 11, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 500 }}>
            Finance
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
            <h1 style={{ margin: 0, fontSize: 24, fontWeight: 600, color: '#0f172a', letterSpacing: '-0.01em' }}>P&L</h1>
            <span style={{ color: '#cbd5e1', fontSize: 16 }}>›</span>
            <span style={{ fontSize: 14, color: '#475569' }}>
              {location ? cleanLocName(location) : `${locNames.length} locations`}
            </span>
            <span style={{ color: '#cbd5e1' }}>·</span>
            <span style={{ fontSize: 14, color: '#475569' }}>{periodKey}</span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {/* Live indicator */}
          <div style={{
            display: 'flex', alignItems: 'center', gap: 6,
            padding: '6px 10px',
            background: lastUpdated ? '#ecfdf5' : '#f8fafc',
            border: `0.5px solid ${lastUpdated ? '#a7f3d0' : '#e2e8f0'}`,
            borderRadius: 999,
            fontSize: 11, fontWeight: 500,
            color: lastUpdated ? '#047857' : '#94a3b8',
          }}>
            <span style={{
              width: 6, height: 6, borderRadius: '50%',
              background: lastUpdated ? '#10b981' : '#cbd5e1',
              boxShadow: lastUpdated ? '0 0 0 2px rgba(16, 185, 129, 0.2)' : 'none',
              animation: lastUpdated ? 'pulse 2s ease-in-out infinite' : 'none',
            }} />
            {lastUpdated ? `Live · updated ${formatAgo(lastUpdated)}` : 'Waiting for data'}
          </div>

          <button
            onClick={() => exportCSV('csv')}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '7px 13px', fontSize: 12, fontWeight: 500,
              background: '#fff', color: '#475569',
              border: '0.5px solid #e2e8f0', borderRadius: 8,
              cursor: 'pointer',
            }}
          >
            <Download size={13} /> CSV
          </button>
          <button
            onClick={() => exportCSV('xlsx')}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '7px 13px', fontSize: 12, fontWeight: 500,
              background: '#0f172a', color: '#fff',
              border: 'none', borderRadius: 8,
              cursor: 'pointer',
            }}
          >
            <Download size={13} /> Excel
          </button>
          <button
            onClick={refresh}
            disabled={refreshing}
            style={{
              display: 'inline-flex', alignItems: 'center',
              padding: 8, background: '#fff',
              border: '0.5px solid #e2e8f0', borderRadius: 8,
              cursor: refreshing ? 'wait' : 'pointer',
            }}
          >
            <RefreshCw size={13} className={refreshing ? styles.spinning : ''} />
          </button>
        </div>
      </div>

      {/* ── Period Status + Close ── */}
      {location && !isAll && (
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '12px 20px',
          background: isClosed ? '#f0fdf4' : '#f8fafc',
          border: `0.5px solid ${isClosed ? '#bbf7d0' : '#e2e8f0'}`,
          borderRadius: 10,
          marginBottom: 16,
          fontSize: 13,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <span style={{ fontWeight: 600, color: '#334155', fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.03em' }}>
              {isClosed ? '🔒 Period Closed' : 'Period Status'}
            </span>
            {!closeStatus.loading && closeStatus.sources.map(s => (
              <div key={s.key} style={{
                display: 'flex', alignItems: 'center', gap: 5,
                padding: '3px 10px',
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 500,
                background: s.status === 'approved' ? '#dcfce7' : s.status === 'posted' ? '#dbeafe' : s.status === 'optional' ? '#f1f5f9' : '#fef3c7',
                color: s.status === 'approved' ? '#166534' : s.status === 'posted' ? '#1e40af' : s.status === 'optional' ? '#64748b' : '#92400e',
              }}>
                <span style={{
                  width: 6, height: 6, borderRadius: '50%',
                  background: s.status === 'approved' ? '#22c55e' : s.status === 'posted' ? '#3b82f6' : s.status === 'optional' ? '#94a3b8' : '#f59e0b',
                }} />
                {s.label}
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {isClosed && closeStatus.closedBy && (
              <span style={{ fontSize: 11, color: '#64748b' }}>
                Closed by {closeStatus.closedBy}
              </span>
            )}
            {!isClosed && isDirector && (
              <button
                onClick={handleClosePeriod}
                disabled={!closeStatus.allReady}
                title={closeStatus.allReady ? 'Close this period' : 'All sources must be posted or approved before closing'}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                  padding: '6px 14px', fontSize: 12, fontWeight: 600,
                  background: closeStatus.allReady ? '#059669' : '#f1f5f9',
                  color: closeStatus.allReady ? '#fff' : '#cbd5e1',
                  opacity: closeStatus.allReady ? 1 : 0.6,
                  border: 'none', borderRadius: 8,
                  cursor: closeStatus.allReady ? 'pointer' : 'not-allowed',
                  transition: 'all 0.15s ease',
                }}
              >
                🔒 Close Period
              </button>
            )}
            {isClosed && isDirector && (
              <button
                onClick={handleReopenPeriod}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                  padding: '6px 14px', fontSize: 12, fontWeight: 500,
                  background: '#fff', color: '#dc2626',
                  border: '1px solid #fecaca', borderRadius: 8,
                  cursor: 'pointer',
                }}
              >
                🔓 Reopen
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── Period-over-period narrative diff (executive summary) ── */}
      {(() => {
        const locLabel = location ? cleanLocName(location) : `${locNames.length} locations`
        const diff = buildPeriodDiff(pnl, priorPnl, history, trailingKeys, locLabel, isAll)
        const bgColor = diff.sentiment === 'positive' ? '#f0fdf4'
                       : diff.sentiment === 'negative' ? '#fef2f2'
                       : '#f8fafc'
        const borderColor = diff.sentiment === 'positive' ? '#bbf7d0'
                           : diff.sentiment === 'negative' ? '#fecaca'
                           : '#e2e8f0'
        const accentColor = diff.sentiment === 'positive' ? '#059669'
                           : diff.sentiment === 'negative' ? '#dc2626'
                           : '#94a3b8'
        return (
          <div style={{
            background: bgColor,
            border: `0.5px solid ${borderColor}`,
            borderLeft: `3px solid ${accentColor}`,
            borderRadius: 10,
            padding: '14px 20px',
            marginBottom: 16,
            display: 'flex',
            alignItems: 'flex-start',
            gap: 12,
          }}>
            <div style={{
              fontSize: 11, color: accentColor,
              textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 600,
              marginTop: 2,
              flexShrink: 0,
            }}>
              Summary
            </div>
            <div style={{
              fontSize: 13, color: '#0f172a', lineHeight: 1.55,
              flex: 1,
            }}>
              {diff.summary}
            </div>
          </div>
        )
      })()}

      {/* ── Negative EBITDA alert ── */}
      {ebitda < 0 && gfs > 0 && (
        <div className={styles.alertBanner}>
          ⚠️ EBITDA is negative for {periodKey} — {fmt$(ebitda)}. Review labor and COGS immediately.
        </div>
      )}

      {/* ── Data freshness bar ── */}
      <div className={styles.freshnessBar}>
        <span className={styles.freshnessLabel}>Data status</span>
        <div className={styles.freshnessPills}>
          {SOURCES.map(s => {
            const posted = !!(pnl[s.key])
            return (
              <button key={s.key} className={`${styles.freshPill} ${posted ? styles.freshPosted : styles.freshMissing}`} onClick={() => navigate(s.path)}>
                <span className={styles.freshDot} />
                {s.label}
              </button>
            )
          })}
        </div>
      </div>



      {/* ── Sub-cafe selector ── */}
      {isParentLocation?.(selectedLocation) && (
        <div style={{ marginBottom: 16 }}>
          <SubCafeBar parentName={selectedLocation} activeSubCafe={null} />
        </div>
      )}
      {getParentName?.(selectedLocation) && (
        <div style={{ marginBottom: 16 }}>
          <SubCafeBar parentName={getParentName(selectedLocation)} activeSubCafe={selectedLocation} />
        </div>
      )}

      {/* ── KPI Strip (Pattern 3, 5 columns) ── */}
      {(() => {
        // Columns defined inline for readability. Each column knows its value,
        // its delta vs prior, its sparkline data, and its color rules.
        const fmtSmall$ = v => {
          if (v == null || isNaN(v)) return '—'
          const abs = Math.abs(v)
          if (abs >= 1_000_000) return '$' + (abs/1_000_000).toFixed(1) + 'M'
          if (abs >= 1_000)     return '$' + Math.round(abs/1_000) + 'k'
          return '$' + Math.round(abs)
        }
        const fmtBig$ = v => {
          if (v == null || isNaN(v)) return '—'
          return '$' + Math.round(v).toLocaleString('en-US')
        }
        const deltaRow = (val, suffix = '', goodIsUp = true) => {
          if (val == null || isNaN(val)) return null
          const up = val >= 0
          const good = goodIsUp ? up : !up
          return (
            <span style={{ fontSize: 11, fontWeight: 500, color: good ? '#059669' : '#dc2626' }}>
              {up ? '▲' : '▼'} {Math.abs(val).toFixed(1)}{suffix}
            </span>
          )
        }
        const columns = [
          {
            label: 'Gross food sales',
            value: fmtBig$(gfs),
            delta: deltaRow(gfsDelta, '%'),
            sub: 'vs last period',
            sparkData: sparkSeries.gfs,
            sparkColor: '#1D9E75',
            valueColor: '#0f172a',
          },
          {
            label: 'Net revenue',
            value: fmtBig$(revenue),
            delta: deltaRow(revDelta, '%'),
            sub: gfs > 0 ? `${Math.round(revenue/gfs*100)}% of GFS` : 'vs last period',
            sparkData: sparkSeries.revenue,
            sparkColor: '#1D9E75',
            valueColor: '#0f172a',
          },
          {
            label: 'EBITDA',
            value: fmtBig$(ebitda),
            delta: ebitdaDelta != null ? (
              <span style={{ fontSize: 11, fontWeight: 500, color: ebitdaDelta >= 0 ? '#059669' : '#dc2626' }}>
                {ebitdaDelta >= 0 ? '▲' : '▼'} {fmtSmall$(ebitdaDelta)}
              </span>
            ) : null,
            sub: 'vs last period',
            sparkData: sparkSeries.ebitda,
            sparkColor: ebitda >= 0 ? '#1D9E75' : '#dc2626',
            valueColor: ebitda >= 0 ? '#0f172a' : '#dc2626',
          },
          {
            label: 'Prime cost %',
            value: primeCost != null ? (primeCost * 100).toFixed(1) + '%' : '—',
            delta: null,
            sub: 'labor + COGS / revenue',
            subColor: '#94a3b8',
            sparkData: sparkSeries.primeCost,
            sparkColor: '#BA7517',
            valueColor: '#0f172a',
          },
          {
            label: 'Labor %',
            value: laborPctNow != null ? laborPctNow.toFixed(1) + '%' : '—',
            delta: laborPctDelta != null ? (
              <span style={{ fontSize: 11, fontWeight: 500, color: laborPctDelta <= 0 ? '#059669' : '#dc2626' }}>
                {laborPctDelta <= 0 ? '▼' : '▲'} {Math.abs(laborPctDelta).toFixed(1)}pp
              </span>
            ) : null,
            sub: 'vs last period',
            sparkData: sparkSeries.laborPct,
            sparkColor: '#1D9E75',
            valueColor: '#0f172a',
          },
          {
            // Honest label: 'COGS % of Sales' only when it's a true COGS (both counts);
            // otherwise 'Est. COGS ÷ Sales' so a purchases-inflated number never
            // masquerades as a precise food-cost %. Click → drill-down (the why).
            label: cr.isEstimate ? 'Est. COGS ÷ Sales' : 'COGS % of Sales',
            value: cr.pct != null ? cr.pct.toFixed(1) + '%' : '—',
            delta: null,
            sub: cr.pct == null
              ? 'no sales this period'
              : cr.isEstimate
                ? `⚠ estimate — ${cr.flagReason} · details ▾`
                : `${fmtSmall$(cr.cogs)} COGS / ${fmtSmall$(cr.sales)} sales · details ▾`,
            subColor: cr.isEstimate && cr.pct != null ? '#d97706' : '#94a3b8',
            sparkData: [],   // no historical series for this card (Sparkline renders a placeholder)
            sparkColor: '#BA7517',
            valueColor: cr.isEstimate && cr.pct != null ? '#d97706' : '#0f172a',
            onClick: () => setShowCogsDetail(v => !v),
          },
          {
            // Total COGS $ — reads the SAME computeTotalCogs helper as the P&L "Total COGS"
            // line, so this headline equals that line exactly ($6,665 = labor+ec+maint+
            // payproc+retail+food; NOT the narrower render totalCOGS). Dollar card like
            // GFS/Revenue/EBITDA. NO healthy-band color: on popup-heavy sites COGS% reads low
            // from revenue-share dilution (not efficiency), so only delta-direction signals —
            // down = green (lower COGS is good), matching the Labor% card.
            label: 'Total COGS',
            value: fmtBig$(totalCogsLine),
            delta: cogsDelta != null ? (
              <span style={{ fontSize: 11, fontWeight: 500, color: cogsDelta <= 0 ? '#059669' : '#dc2626' }}>
                {cogsDelta <= 0 ? '▼' : '▲'} {fmtSmall$(Math.abs(cogsDelta))}
              </span>
            ) : null,
            // Ties the dollar to the ratio (Total COGS ÷ total GFS), like the Net-revenue
            // card's "% of GFS" — does NOT duplicate card #6's dedicated COGS % of Sales.
            sub: gfs > 0 ? `${Math.round(totalCogsLine / gfs * 100)}% of GFS` : 'vs last period',
            sparkData: sparkSeries.cogs,
            sparkColor: '#BA7517',
            valueColor: '#0f172a',
          },
        ]
        return (
          <div style={{
            background: '#fff',
            border: '0.5px solid #e5e7eb',
            borderRadius: 12,
            padding: '22px 28px',
            marginBottom: 24,
            display: 'grid',
            gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
            gap: 0,
          }}>
            {columns.map((c, i) => (
              <div key={c.label} onClick={c.onClick} style={{
                padding: i === 0 ? '0 24px 0 0'
                        : i === columns.length - 1 ? '0 0 0 24px'
                        : '0 24px',
                borderRight: i < columns.length - 1 ? '0.5px solid #e5e7eb' : 'none',
                minWidth: 0,
                cursor: c.onClick ? 'pointer' : 'default',
              }}>
                <div style={{ fontSize: 11, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 500, marginBottom: 10 }}>
                  {c.label}
                </div>
                <div style={{ fontSize: 24, fontWeight: 500, color: c.valueColor, letterSpacing: '-0.01em', lineHeight: 1.15 }}>
                  {c.value}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 7, minHeight: 14 }}>
                  {c.delta}
                  <span style={{ fontSize: 11, color: c.subColor || '#94a3b8' }}>{c.sub}</span>
                </div>
                <div style={{ marginTop: 10 }}>
                  <Sparkline data={c.sparkData} color={c.sparkColor} />
                </div>
              </div>
            ))}
          </div>
        )
      })()}

      {/* ── LAYER 3 · COGS %-of-sales drill-down (audit + why the estimate flag) ── */}
      {showCogsDetail && (
        <div style={{
          margin: '-12px 0 24px', padding: '16px 20px', borderRadius: 12,
          border: `1px solid ${cr.isEstimate ? '#fde68a' : '#e5e7eb'}`,
          background: cr.isEstimate ? '#fffbeb' : '#f8fafc',
        }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: '#0f172a', marginBottom: 10 }}>
            COGS % of Sales — how it’s calculated ({cleanLocName(location) || 'this location'} · {periodKey})
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 8, fontSize: 14, color: '#334155', fontVariantNumeric: 'tabular-nums' }}>
            <span>Opening <b>{fmt$(cr.opening)}</b></span><span>+</span>
            <span>Purchases <b>{fmt$(cr.purchases)}</b></span><span>−</span>
            <span>Closing <b>{fmt$(cr.closing)}</b></span><span>=</span>
            <span><b>COGS {fmt$(cr.cogs)}</b></span>
            <span style={{ margin: '0 4px' }}>÷</span>
            <span>Total sales <b>{fmt$(cr.sales)}</b></span><span>=</span>
            <span style={{ fontWeight: 800, color: cr.isEstimate ? '#b45309' : '#0f766e' }}>{cr.pct != null ? cr.pct.toFixed(1) + '%' : '—'}</span>
          </div>
          {cr.isEstimate ? (
            <div style={{ marginTop: 10, fontSize: 12.5, color: '#92400e', lineHeight: 1.5 }}>
              ⚠ <b>Estimate — {cr.flagReason}.</b> {!cr.hasClosing
                ? 'No closing inventory count was entered for this period, so COGS defaults to opening + purchases (nothing subtracted) — it reads HIGH. Enter the closing count on the Inventory tab for a true COGS. A high number here means “you haven’t counted,” not “food cost is out of control.”'
                : 'No opening count from the prior period, so the calc is incomplete. Once the prior week is counted this becomes a true COGS.'}
            </div>
          ) : (
            <div style={{ marginTop: 10, fontSize: 12.5, color: '#64748b', lineHeight: 1.5 }}>
              True COGS — both opening and closing inventory counts are in for this period. Denominator is TOTAL Gross Food Sales, so this is the standard food-cost % (28–35% healthy). On popup-heavy sites it reads low: revenue-share popup sales carry no inventory COGS (that payout is booked separately), so they dilute the ratio.
            </div>
          )}
          {cr.sales === 0 && (
            <div style={{ marginTop: 8, fontSize: 12.5, color: '#64748b' }}>No sales this period — ratio not shown (would divide by zero).</div>
          )}
        </div>
      )}

      {/* ── Scenario scratchpad ── */}
      {(() => {
        const fmtSlim = v => {
          if (v == null || isNaN(v)) return '—'
          const abs = Math.abs(v)
          if (abs >= 1_000_000) return '$' + (abs/1_000_000).toFixed(1) + 'M'
          if (abs >= 1_000)     return '$' + Math.round(abs/1_000) + 'k'
          return '$' + Math.round(abs)
        }
        const Slider = ({ label, value, onChange, min, max, step, suffix, leftLabel, rightLabel }) => (
          <div style={{ marginBottom: 18 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 6 }}>
              <label style={{ fontSize: 12, color: '#475569', fontWeight: 500 }}>{label}</label>
              <span style={{
                fontSize: 13, fontWeight: 500,
                color: value === 0 ? '#94a3b8' : value > 0 ? '#dc2626' : '#059669',
                fontVariantNumeric: 'tabular-nums',
              }}>
                {value > 0 ? '+' : ''}{value}{suffix}
              </span>
            </div>
            <input
              type="range"
              min={min}
              max={max}
              step={step}
              value={value}
              onChange={e => onChange(parseFloat(e.target.value))}
              style={{
                width: '100%',
                accentColor: value === 0 ? '#94a3b8' : value > 0 ? '#dc2626' : '#059669',
                cursor: 'pointer',
              }}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 2 }}>
              <span style={{ fontSize: 10, color: '#cbd5e1' }}>{leftLabel}</span>
              <span style={{ fontSize: 10, color: '#cbd5e1' }}>{rightLabel}</span>
            </div>
          </div>
        )

        return (
          <div style={{
            background: '#fff',
            border: '0.5px solid #e5e7eb',
            borderRadius: 12,
            marginBottom: 24,
            overflow: 'hidden',
          }}>
            {/* Header bar — always visible, click to toggle */}
            <button
              onClick={() => setScenarioOpen(v => !v)}
              style={{
                width: '100%',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '14px 24px',
                background: scenarioActive ? '#fef3c7' : '#fff',
                border: 'none',
                borderBottom: scenarioOpen ? '0.5px solid #e5e7eb' : 'none',
                cursor: 'pointer',
                fontFamily: 'inherit',
                textAlign: 'left',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{
                  width: 28, height: 28, borderRadius: 6,
                  background: scenarioActive ? '#f59e0b' : '#f1f5f9',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  <span style={{
                    fontSize: 13,
                    color: scenarioActive ? '#fff' : '#64748b',
                    fontWeight: 600,
                  }}>
                    ƒ
                  </span>
                </div>
                <div>
                  <div style={{ fontSize: 11, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 500 }}>
                    Scenario
                  </div>
                  <div style={{ fontSize: 14, color: '#0f172a', fontWeight: 500, marginTop: 1 }}>
                    {scenarioActive
                      ? `${scenarioEbitdaDelta >= 0 ? '+' : ''}${fmtSlim(scenarioEbitdaDelta)} EBITDA impact`
                      : 'Run a what-if scenario'}
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                {scenarioActive && (
                  <span
                    onClick={e => { e.stopPropagation(); resetScenario() }}
                    style={{
                      fontSize: 11, color: '#64748b', fontWeight: 500,
                      padding: '4px 10px',
                      border: '0.5px solid #e2e8f0', borderRadius: 6,
                      background: '#fff',
                      cursor: 'pointer',
                    }}
                  >
                    Reset
                  </span>
                )}
                <span style={{ fontSize: 16, color: '#94a3b8' }}>{scenarioOpen ? '−' : '+'}</span>
              </div>
            </button>

            {/* Body — sliders + projection */}
            {scenarioOpen && (
              <div style={{ padding: '20px 24px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 32 }}>
                {/* Left: sliders */}
                <div>
                  <div style={{ fontSize: 11, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 500, marginBottom: 14 }}>
                    Adjust inputs
                  </div>
                  <Slider
                    label="Revenue volume"
                    value={revenueDelta}
                    onChange={setRevenueDelta}
                    min={-30} max={30} step={1} suffix="%"
                    leftLabel="−30%" rightLabel="+30%"
                  />
                  <Slider
                    label="Labor as % of GFS"
                    value={laborDelta}
                    onChange={setLaborDelta}
                    min={-5} max={5} step={0.1} suffix="pp"
                    leftLabel="−5pp" rightLabel="+5pp"
                  />
                  <Slider
                    label="Food cost as % of revenue"
                    value={foodCostDelta}
                    onChange={setFoodCostDelta}
                    min={-5} max={5} step={0.1} suffix="pp"
                    leftLabel="−5pp" rightLabel="+5pp"
                  />
                  <label style={{
                    display: 'flex', alignItems: 'center', gap: 8,
                    marginTop: 16, padding: '10px 12px',
                    background: '#f8fafc',
                    border: '0.5px solid #e2e8f0', borderRadius: 8,
                    cursor: 'pointer',
                  }}>
                    <input
                      type="checkbox"
                      checked={applyToTable}
                      onChange={e => setApplyToTable(e.target.checked)}
                      style={{ cursor: 'pointer' }}
                    />
                    <span style={{ fontSize: 12, color: '#475569' }}>
                      Show scenario column in P&L table below
                    </span>
                  </label>
                </div>

                {/* Right: projected output */}
                <div>
                  <div style={{ fontSize: 11, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 500, marginBottom: 14 }}>
                    Projected at period close
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                    {[
                      { label: 'GFS', value: scenGfs, baseline: gfs, fmt: fmtSlim },
                      { label: 'EBITDA', value: scenEbitda, baseline: ebitda, fmt: fmtSlim, primaryColor: scenEbitda >= 0 ? '#0f172a' : '#dc2626' },
                      { label: 'Prime cost %', value: scenPrime != null ? (scenPrime * 100) : null, baseline: primeCost != null ? primeCost * 100 : null, fmt: v => v != null ? v.toFixed(1) + '%' : '—', goodIsDown: true },
                      { label: 'Labor %', value: scenLaborPct != null ? (scenLaborPct * 100) : null, baseline: laborPctNow, fmt: v => v != null ? v.toFixed(1) + '%' : '—', goodIsDown: true },
                    ].map(o => {
                      const delta = (o.value != null && o.baseline != null) ? o.value - o.baseline : null
                      const showDelta = delta != null && Math.abs(delta) > 0.001
                      const goodIsDown = o.goodIsDown
                      const deltaColor = !showDelta ? '#94a3b8'
                                       : goodIsDown ? (delta < 0 ? '#059669' : '#dc2626')
                                       : (delta > 0 ? '#059669' : '#dc2626')
                      return (
                        <div key={o.label} style={{
                          padding: '12px 14px',
                          background: '#f8fafc',
                          border: '0.5px solid #e2e8f0',
                          borderRadius: 8,
                        }}>
                          <div style={{ fontSize: 10, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 500, marginBottom: 4 }}>
                            {o.label}
                          </div>
                          <div style={{ fontSize: 18, fontWeight: 500, color: o.primaryColor || '#0f172a', letterSpacing: '-0.01em' }}>
                            {o.fmt(o.value)}
                          </div>
                          {showDelta && (
                            <div style={{ fontSize: 10, color: deltaColor, marginTop: 3, fontWeight: 500 }}>
                              {delta >= 0 ? '▲' : '▼'} {o.fmt(Math.abs(delta))} from baseline
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        )
      })()}

      {/* ── P&L Table ── */}
      {loading ? (
        <div className={styles.loading}>Loading P&L data...</div>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr className={styles.thead}>
                <th className={styles.thLabel}>Line item</th>
                <th className={styles.thVal}>Actual</th>
                <th className={styles.thVal} style={{ color: '#64748b' }}>Projected close</th>
                {applyToTable && scenarioActive && (
                  <th className={styles.thVal} style={{ color: '#b45309' }}>Scenario</th>
                )}
                <th className={styles.thVal}>Budget</th>
                <th className={styles.thVal}>Variance</th>
                <th className={styles.thVal} style={{ color: '#666' }}>Prior period</th>
              </tr>
            </thead>

            {schema.map(section => {
              const isCollapsed = collapsed[section.id]
              return (
                <tbody key={section.id}>
                  <tr className={styles.section} onClick={() => toggle(section.id)}>
                    <td colSpan={applyToTable && scenarioActive ? 7 : 6} className={styles.sectionCell} style={{ borderTopColor: section.color, color: section.color }}>
                      <span className={styles.sectionToggle}>
                        {isCollapsed ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
                      </span>
                      {section.label.toUpperCase()}
                    </td>
                  </tr>

                  {!isCollapsed && section.lines.map(line => {
                    if (line.pct) {
                      const v = line.computeFn ? line.computeFn(pnl) : null
                      const est = line.estFn ? line.estFn(pnl) : false
                      return (
                        <tr key={line.key} className={styles.pctRow}>
                          <td className={styles.label} style={{ paddingLeft: 16 + (line.indent||0) * 14, fontStyle: 'italic', color: est ? '#b45309' : '#888' }}>
                            {line.label}{est && v != null ? ' (est. — no count)' : ''}
                          </td>
                          <td className={styles.val} style={{ color: est ? '#b45309' : '#888' }}>{v != null ? fmtPct(v) : '—'}</td>
                          <td />
                          {applyToTable && scenarioActive && <td />}
                          <td /><td /><td />
                        </tr>
                      )
                    }

                    const actual    = resolveVal(line, pnl)
                    const prior     = resolveVal(line, priorPnl)
                    const budget    = line.budgetKey ? (pnl[line.budgetKey] ?? null) : (pnl['budget_' + line.key] ?? null)
                    const variance  = actual != null && budget != null ? actual - budget : null
                    const vsPrior   = actual != null && prior != null && prior !== 0 ? actual - prior : null
                    const projected = projectedClose(actual)
                    const anomaly   = detectAnomaly(line, actual, budget)

                    return (
                      <tr
                        key={line.key}
                        className={`${styles.row} ${line.bold ? styles.bold : ''} ${line.highlight ? styles.highlight : ''}`}
                        onClick={() => setWhyLine({ line, actual, budget, prior })}
                        style={{ cursor: 'pointer' }}
                      >
                        <td className={styles.label} style={{ paddingLeft: 16 + (line.indent||0) * 14 }}>
                          {anomaly && (
                            <span
                              title={anomaly.reason}
                              style={{
                                display: 'inline-block',
                                width: 6, height: 6, borderRadius: '50%',
                                background: anomaly.severity === 'alert' ? '#dc2626' : '#f59e0b',
                                marginRight: 6,
                                verticalAlign: 'middle',
                                boxShadow: anomaly.severity === 'alert'
                                  ? '0 0 0 2px rgba(220, 38, 38, 0.2)'
                                  : '0 0 0 2px rgba(245, 158, 11, 0.2)',
                              }}
                            />
                          )}
                          {line.label}
                          {line.drillTo && (
                            <button className={styles.drillBtn} onClick={e => { e.stopPropagation(); navigate(line.drillTo) }}>
                              <ExternalLink size={10} />
                            </button>
                          )}
                        </td>
                        <td className={styles.val} style={{
                          color: line.danger && actual > 0 ? '#dc2626'
                               : line.highlight ? (actual >= 0 ? '#059669' : '#dc2626')
                               : undefined
                        }}>
                          {actual != null ? fmt$(actual) : '—'}
                        </td>
                        <td className={styles.val} style={{ color: '#64748b', fontStyle: 'italic' }}>
                          {projected != null ? fmt$(projected) : '—'}
                        </td>
                        {applyToTable && scenarioActive && (() => {
                          const scenVal = line.computeFn ? line.computeFn(scenarioPnl) : scenarioPnl[line.key]
                          const scenDelta = scenVal != null && actual != null ? scenVal - actual : null
                          return (
                            <td className={styles.val} style={{ color: '#b45309', fontWeight: 500 }}>
                              {scenVal != null ? fmt$(scenVal) : '—'}
                              {scenDelta != null && Math.abs(scenDelta) > 0.5 && (
                                <div style={{ fontSize: 10, color: scenDelta > 0 ? '#dc2626' : '#059669', marginTop: 2 }}>
                                  {scenDelta >= 0 ? '+' : ''}{fmt$(scenDelta)}
                                </div>
                              )}
                            </td>
                          )
                        })()}
                        <td className={styles.val} style={{ color: '#888' }}>
                          {budget != null && budget !== 0 ? fmt$(budget) : '—'}
                        </td>
                        <td className={styles.val} style={{ color: varColor(variance) }}>
                          {variance != null ? (variance >= 0 ? '+' : '') + fmt$(variance) : '—'}
                        </td>
                        <td className={styles.val} style={{ color: vsPrior != null ? varColor(vsPrior) : '#bbb', fontSize: 12 }}>
                          {vsPrior != null ? (vsPrior >= 0 ? '▲' : '▼') + ' ' + fmt$(Math.abs(vsPrior)) : prior != null && prior !== 0 ? fmt$(prior) : '—'}
                        </td>
                      </tr>
                    )
                  })}
                  <tr className={styles.gap}><td colSpan={applyToTable && scenarioActive ? 7 : 6} /></tr>
                </tbody>
              )
            })}


          </table>
        </div>
      )}

      {/* ── Why Panel (side drawer) ── */}
      {whyLine && (
        <WhyPanel
          line={whyLine.line}
          actual={whyLine.actual}
          budget={whyLine.budget}
          prior={whyLine.prior}
          periodKey={periodKey}
          history={history}
          trailingKeys={trailingKeys}
          orgId={orgId}
          location={location}
          isAllLocations={isAll}
          onClose={() => setWhyLine(null)}
        />
      )}

      {/* ── 12-period trend (small multiples) ── */}
      {(() => {
        // Build chart-ready data: array of { period, revenue, ebitda, primeCost, laborPct }
        // from trailingKeys + history. Skip if no data anywhere.
        const chartData = trailingKeys.map((k, i) => ({
          period: k.replace(/^\d+-/, ''),  // strip year for compactness ("P04-W2")
          fullPeriod: k,
          revenue:   sparkSeries.revenue[i],
          ebitda:    sparkSeries.ebitda[i],
          primeCost: sparkSeries.primeCost[i],
          laborPct:  sparkSeries.laborPct[i],
        }))
        const hasAnyData = chartData.some(d =>
          (d.revenue && d.revenue !== 0) ||
          (d.ebitda && d.ebitda !== 0) ||
          (d.primeCost != null && d.primeCost !== 0) ||
          (d.laborPct != null && d.laborPct !== 0)
        )
        if (!hasAnyData) return null  // hide entirely until there's something to chart

        const fmtDollar = v => '$' + Math.round(v / 1000) + 'k'
        const fmtPercent = v => v != null ? v.toFixed(1) + '%' : ''

        const charts = [
          { key: 'revenue',   label: 'Net revenue',  color: '#1D9E75', fmt: fmtDollar,  refLine: null },
          { key: 'ebitda',    label: 'EBITDA',       color: '#1D9E75', fmt: fmtDollar,  refLine: 0 },
          { key: 'primeCost', label: 'Prime cost %', color: '#BA7517', fmt: fmtPercent, refLine: null },
          { key: 'laborPct',  label: 'Labor %',      color: '#1D9E75', fmt: fmtPercent, refLine: null },
        ]

        return (
          <div style={{
            background: '#fff',
            border: '0.5px solid #e5e7eb',
            borderRadius: 12,
            padding: '22px 28px',
            marginTop: 24,
            marginBottom: 24,
          }}>
            <div style={{ fontSize: 11, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 500, marginBottom: 4 }}>
              12-period trend
            </div>
            <div style={{ fontSize: 14, color: '#475569', marginBottom: 18 }}>
              Trailing 12 periods · {trailingKeys[0]} – {trailingKeys[trailingKeys.length - 1]}
            </div>
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
              gap: 18,
            }}>
              {charts.map(c => {
                const data = chartData.map(d => ({ period: d.period, value: d[c.key] }))
                const validValues = data.map(d => d.value).filter(v => v != null && !isNaN(v))
                if (validValues.length < 2) {
                  return (
                    <div key={c.key} style={{
                      border: '0.5px solid #e5e7eb',
                      borderRadius: 8,
                      padding: '14px 16px',
                      minHeight: 200,
                    }}>
                      <div style={{ fontSize: 11, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 500, marginBottom: 8 }}>
                        {c.label}
                      </div>
                      <div style={{ fontSize: 12, color: '#cbd5e1', display: 'flex', alignItems: 'center', justifyContent: 'center', height: 140 }}>
                        Not enough data
                      </div>
                    </div>
                  )
                }
                const latest = validValues[validValues.length - 1]
                const earliest = validValues[0]
                const change = latest - earliest
                const changePct = earliest !== 0 ? (change / Math.abs(earliest)) * 100 : null
                return (
                  <div key={c.key} style={{
                    border: '0.5px solid #e5e7eb',
                    borderRadius: 8,
                    padding: '14px 16px',
                  }}>
                    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 4 }}>
                      <div style={{ fontSize: 11, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 500 }}>
                        {c.label}
                      </div>
                      {changePct != null && (
                        <div style={{
                          fontSize: 11,
                          fontWeight: 500,
                          color: (c.key === 'laborPct' || c.key === 'primeCost') ? (changePct <= 0 ? '#059669' : '#dc2626') : (changePct >= 0 ? '#059669' : '#dc2626'),
                        }}>
                          {changePct >= 0 ? '+' : ''}{Math.round(changePct)}% over period
                        </div>
                      )}
                    </div>
                    <div style={{ fontSize: 18, fontWeight: 500, color: '#0f172a', marginBottom: 8, letterSpacing: '-0.01em' }}>
                      {c.fmt(latest)}
                    </div>
                    <RResponsiveContainer width="100%" height={140}>
                      <LineChart data={data} margin={{ top: 5, right: 6, bottom: 0, left: -10 }}>
                        <RXAxis
                          dataKey="period"
                          tick={{ fontSize: 9, fill: '#94a3b8' }}
                          interval={Math.max(0, Math.floor(data.length / 6) - 1)}
                          axisLine={{ stroke: '#e5e7eb' }}
                          tickLine={false}
                        />
                        <RYAxis
                          tick={{ fontSize: 9, fill: '#94a3b8' }}
                          tickFormatter={c.fmt}
                          axisLine={false}
                          tickLine={false}
                          width={50}
                        />
                        {c.refLine != null && (
                          <RReferenceLine y={c.refLine} stroke="#cbd5e1" strokeDasharray="2 3" />
                        )}
                        <RTooltip
                          contentStyle={{
                            background: '#0f172a', border: 'none', borderRadius: 6,
                            fontSize: 11, padding: '6px 10px',
                          }}
                          labelStyle={{ color: '#cbd5e1' }}
                          itemStyle={{ color: '#fff' }}
                          formatter={v => v != null ? c.fmt(v) : '—'}
                        />
                        <RLine
                          type="monotone"
                          dataKey="value"
                          stroke={c.color}
                          strokeWidth={2}
                          dot={{ r: 2, fill: c.color }}
                          activeDot={{ r: 4 }}
                          isAnimationActive={false}
                          connectNulls
                        />
                      </LineChart>
                    </RResponsiveContainer>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })()}

      {/* ── Location ranking table (All Locations only) ── */}
      {isAll && locationData.length > 0 && (
        <div className={styles.rankingWrap}>
          <div className={styles.rankingHeader}>Location Performance — {periodKey}</div>
          <div className={styles.rankingScroll}>
          <table className={styles.rankingTable}>
            <thead>
              <tr>
                <th>#</th>
                <th>Location</th>
                <th style={{ textAlign: 'right' }}>GFS</th>
                <th style={{ textAlign: 'right' }}>EBITDA</th>
                <th style={{ textAlign: 'right' }}>EBITDA %</th>
              </tr>
            </thead>
            <tbody>
              {locationData.map((loc, i) => (
                <tr key={loc.name} className={styles.rankRow} onClick={() => navigate('/dashboard')}>
                  <td className={styles.rankNum} style={{ color: i === 0 ? '#059669' : i === locationData.length - 1 ? '#dc2626' : '#999' }}>
                    {i + 1}
                  </td>
                  <td className={styles.rankName}>{cleanLocName(loc.name)}</td>
                  <td style={{ textAlign: 'right' }}>{fmt$(loc.gfs)}</td>
                  <td style={{ textAlign: 'right', color: loc.ebitda >= 0 ? '#059669' : '#dc2626', fontWeight: 700 }}>{fmt$(loc.ebitda)}</td>
                  <td style={{ textAlign: 'right', color: loc.ebitdaPct != null ? (loc.ebitdaPct >= 0 ? '#059669' : '#dc2626') : '#bbb' }}>
                    {loc.ebitdaPct != null ? fmtPct(loc.ebitdaPct) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}
    </div>
  )
}