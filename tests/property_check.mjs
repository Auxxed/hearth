// Property-based tests for Hearth financial math, sanitizers, debt simulation, and share codec.
import test from "node:test"
import assert from "node:assert/strict"
import { loadHearth } from "./bench.mjs"

const H = loadHearth()

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function naiveDebtOracle(loans, extraMonthly, strategy) {
  const active = loans.filter(l => Number.isFinite(l.balance) && l.balance > 0).map(l => ({
    balance: l.balance, apr: Math.max(0, Math.min(40, l.apr || 0)), minPay: Math.max(l.minPay || 0, 1)
  }))
  if (!active.length) return { months: 0, totalInterest: 0 }
  let months = 0, totalInterest = 0
  const maxMonths = 480
  while (months < maxMonths) {
    let rem = active.reduce((a, l) => a + l.balance, 0)
    if (rem <= 0.01) break
    months += 1
    let freed = Math.max(0, Number(extraMonthly) || 0)
    for (const l of active) {
      if (l.balance <= 0) { freed += l.minPay; continue }
      const interest = l.balance * ((l.apr / 100) / 12)
      totalInterest += interest
      l.balance += interest
      const pay = Math.min(l.balance, l.minPay)
      l.balance -= pay
      if (l.balance <= 0.01) { freed += (l.minPay - pay); l.balance = 0 }
    }
    if (freed > 0) {
      const alive = active.filter(l => l.balance > 0)
      alive.sort((a, b) => strategy === "snowball"
        ? (a.balance - b.balance || b.apr - a.apr)
        : (b.apr - a.apr || a.balance - b.balance))
      for (const l of alive) {
        if (freed <= 0) break
        const pay = Math.min(l.balance, freed)
        l.balance -= pay
        freed -= pay
        if (l.balance <= 0.01) l.balance = 0
      }
    }
  }
  return { months, totalInterest }
}

test("simulateDebtPayoff matches naive oracle across 200 random loan portfolios (avalanche & snowball)", () => {
  const rng = mulberry32(12345)
  for (let t = 0; t < 200; t++) {
    const count = 1 + Math.floor(rng() * 8)
    const loans = []
    for (let i = 0; i < count; i++) {
      loans.push({
        id: "l" + i, name: "L" + i, kind: "other",
        balance: Math.round(rng() * 25000),
        apr: Math.round(rng() * 2800) / 100,
        minPay: 25 + Math.round(rng() * 400),
      })
    }
    const extra = Math.round(rng() * 600)
    for (const strat of ["avalanche", "snowball"]) {
      const got = H.simulateDebtPayoff(loans, extra, strat)
      const exp = naiveDebtOracle(loans, extra, strat)
      assert.equal(got.months, exp.months)
      assert.ok(Math.abs(got.totalInterest - exp.totalInterest) < 1e-6)
    }
  }
})

test("cleanSettings & cleanFuture preserve defaults on null/empty/boolean instead of coercing to 0", () => {
  for (const bad of [null, undefined, "", "   ", false, true, NaN, Infinity]) {
    assert.equal(H.cleanSettings({ split: "custom", customSplitYou: bad }).customSplitYou, 50)
    assert.equal(H.cleanFuture({ returnPct: bad }).returnPct, 7.5)
    assert.equal(H.numOrNull(bad, 0, 100), null)
  }
  assert.equal(H.cleanSettings({ split: "custom", customSplitYou: 0 }).customSplitYou, 0)
  assert.equal(H.cleanFuture({ returnPct: 0 }).returnPct, 0)
})

test("sanitizers and financial math never leak Infinity or NaN", () => {
  const acc = H.cleanAccount({
    cash: Infinity, loans: [{ balance: Infinity, apr: Infinity, minPay: Infinity }]
  })
  assert.equal(acc.cash, 0)
  assert.equal(acc.loans[0].balance, 0)
  assert.equal(acc.loans[0].apr, 0)
  assert.equal(acc.loans[0].minPay, 0)
  assert.equal(H.monthlyOf(Infinity, "monthly"), 0)
  assert.equal(H.monthlyOf(true, "monthly"), 0)
  assert.ok(Number.isFinite(H.futureValue(NaN, Infinity, NaN, -5)))
})

test("household accounting identities hold across 150 random ledgers", () => {
  const rng = mulberry32(777)
  const cadences = ["weekly", "monthly", "yearly"]
  const owners = ["you", "partner", "shared"]
  const kinds = ["expense", "personal", "subscription"]
  for (let t = 0; t < 150; t++) {
    const ledger = H.defaultLedger()
    ledger.people.you.income.payNet = Math.round(rng() * 4000)
    ledger.people.partner.income.payNet = Math.round(rng() * 4000)
    ledger.items = []
    const n = Math.floor(rng() * 25)
    for (let i = 0; i < n; i++) {
      ledger.items.push({
        id: "i" + i,
        kind: kinds[Math.floor(rng() * 3)],
        name: "B" + i,
        amount: Math.round(rng() * 2000),
        cadence: cadences[Math.floor(rng() * 3)],
        owner: owners[Math.floor(rng() * 3)],
        category: "other",
        note: "",
        dueDay: null,
        paid: rng() > 0.5,
      })
    }
    ledger.settings.split = ["separate", "income", "even", "custom"][t % 4]
    ledger.settings.customSplitYou = Math.floor(rng() * 101)
    H.state.people = ledger.people
    H.state.items = ledger.items
    H.state.future = ledger.future
    H.state.settings = ledger.settings
    const s = H.summarize()
    // Conservation of expenses: you + partner == household
    assert.ok(Math.abs((s.people.you.expenseMonthly + s.people.partner.expenseMonthly) - s.household.expenseMonthly) < 1e-6)
    // Conservation of split: fairYou + fairPartner == householdBillsMonthly
    assert.ok(Math.abs((s.split.fairYou + s.split.fairPartner) - s.household.householdBillsMonthly) < 1e-6)
    // Conservation of income: you + partner == household
    assert.ok(Math.abs((s.people.you.incomeMonthly + s.people.partner.incomeMonthly) - s.household.incomeMonthly) < 1e-6)
    // Net worth = assets - debts
    assert.ok(Math.abs((s.future.totalAssets - s.future.totalDebts) - s.future.netWorth) < 1e-6)
  }
})

test("encodeShare / decodeShare round-trips arbitrary Unicode ledgers", () => {
  const ledger = H.defaultLedger()
  ledger.people.you.name = "Alex — élan 🏠"
  ledger.items[0].name = "Rent (Apt #4B) — café"
  ledger.items[0].amount = 2450.5
  const payload = { v: 8, people: ledger.people, items: ledger.items, future: ledger.future, settings: ledger.settings }
  const round = H.decodeShare(H.encodeShare(payload))
  assert.ok(round)
  assert.equal(round.people.you.name, "Alex — élan 🏠")
  assert.equal(round.items[0].name, "Rent (Apt #4B) — café")
  assert.equal(round.items[0].amount, 2450.5)
})
