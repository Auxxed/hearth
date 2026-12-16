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

function incomePerson(over) {
  return {
    id: "partner",
    name: "Partner",
    income: Object.assign({
      payBasis: "hourly",
      hourlyWage: null,
      hoursPerWeek: null,
      annualSalary: null,
      payCadence: "biweekly",
      payNet: null,
      contrib401kPct: null,
      employerMatchPct: null,
      supplementalMonthly: null,
    }, over),
  }
}

test("salary mode 401(k) and per-check gross use annual salary, and take-home does not", () => {
  const wage = 19.75
  const hours = 37.5
  const salary = 52345.67
  const contrib = 6.5
  const match = 3.25
  const salaried = incomePerson({
    payBasis: "salary",
    hourlyWage: wage,
    hoursPerWeek: hours,
    annualSalary: salary,
    payCadence: "biweekly",
    payNet: 1650.4,
    contrib401kPct: contrib,
    employerMatchPct: match,
    supplementalMonthly: 125,
  })
  const k = H.yearly401kParts(salaried)
  assert.equal(k.emp, salary * (contrib / 100))
  assert.equal(k.match, salary * (match / 100))
  assert.equal(k.total, k.emp + k.match)
  assert.equal(H.grossYearly(salaried), salary)
  assert.equal(H.periodGross(salaried), salary / 26)
  // Take-home is still net × pay periods, plus side income. The salary is not added in.
  const takeHomeYear = 1650.4 * 26 + 125 * 12
  assert.equal(H.personYearlyIncome(salaried), takeHomeYear)
  assert.equal(H.personMonthlyIncome(salaried), (1650.4 * 26) / 12 + 125)

  const even = incomePerson({
    payBasis: "salary",
    annualSalary: 54600,
    payCadence: "biweekly",
    payNet: 1600,
    contrib401kPct: 10,
    employerMatchPct: 4,
  })
  assert.equal(H.yearly401kParts(even).emp, 5460)
  assert.equal(H.yearly401kParts(even).match, 2184)
  assert.equal(H.periodGross(even), 2100)

  const matchOnly = incomePerson({
    payBasis: "salary",
    annualSalary: 48000,
    payCadence: "monthly",
    contrib401kPct: 0,
    employerMatchPct: 4,
  })
  assert.equal(H.yearly401kParts(matchOnly).emp, 0)
  assert.equal(H.yearly401kParts(matchOnly).match, 1920)
  assert.equal(H.periodGross(matchOnly), 4000)

  for (const missing of [null, 0, -1, "", "  ", false, Infinity]) {
    const empty = incomePerson({
      payBasis: "salary",
      annualSalary: missing,
      hourlyWage: 40,
      hoursPerWeek: 40,
      contrib401kPct: 10,
      employerMatchPct: 10,
    })
    const cleaned = H.cleanPerson(empty, "partner")
    assert.equal(cleaned.income.payBasis, "salary")
    assert.equal(H.yearly401kParts(cleaned).total, 0)
    assert.equal(H.grossYearly(cleaned), null)
    assert.equal(H.periodGross(cleaned), null)
  }

  const hourly = incomePerson({
    payBasis: "hourly",
    hourlyWage: wage,
    hoursPerWeek: hours,
    annualSalary: 999999,
    payCadence: "biweekly",
    payNet: 1650.4,
    contrib401kPct: contrib,
    employerMatchPct: match,
    supplementalMonthly: 125,
  })
  const hk = H.yearly401kParts(hourly)
  const weekly = wage * hours
  assert.equal(hk.emp, weekly * 52 * (contrib / 100))
  assert.equal(hk.match, weekly * 52 * (match / 100))
  assert.equal(H.grossYearly(hourly), weekly * 52)
  assert.equal(H.periodGross(hourly), (weekly * 52) / 26)
  assert.equal(H.personMonthlyIncome(hourly), H.personMonthlyIncome(salaried))

  // Flipping the basis keeps both sets of numbers and only changes which gross is used.
  salaried.income.payBasis = "hourly"
  assert.equal(salaried.income.annualSalary, salary)
  assert.equal(salaried.income.hourlyWage, wage)
  assert.equal(salaried.income.hoursPerWeek, hours)
  assert.equal(H.yearly401kParts(salaried).emp, weekly * 52 * (contrib / 100))
  salaried.income.payBasis = "salary"
  assert.equal(H.yearly401kParts(salaried).emp, salary * (contrib / 100))
  assert.equal(H.personYearlyIncome(salaried), takeHomeYear)

  const you = incomePerson({
    payBasis: "hourly",
    hourlyWage: 20,
    hoursPerWeek: 40,
    annualSalary: 200000,
    payCadence: "weekly",
    payNet: 700,
    contrib401kPct: 5,
    employerMatchPct: 0,
  })
  you.id = "you"
  assert.equal(H.personMonthlyIncome(you) + H.personMonthlyIncome(salaried), (700 * 52) / 12 + (1650.4 * 26) / 12 + 125)
  assert.equal(H.yearly401kParts(you).total, 20 * 40 * 52 * 0.05)
  assert.notEqual(H.yearly401kParts(you).total, 200000 * 0.05)

  assert.equal(H.periodGross(incomePerson({ payBasis: "salary", annualSalary: 60000, payCadence: "semimonthly" })), 2500)
  assert.equal(H.periodGross(incomePerson({ payBasis: "salary", annualSalary: 52000, payCadence: "weekly" })), 1000)

  const fresh = H.defaultLedger()
  H.state.people = { you: H.cleanPerson(you, "you"), partner: H.cleanPerson(salaried, "partner") }
  H.state.items = []
  H.state.future = fresh.future
  H.state.settings = fresh.settings
  const sum = H.summarize()
  const expK = 20 * 40 * 52 * 0.05 + salary * ((contrib + match) / 100)
  assert.ok(Math.abs(sum.household.yearly401k - expK) < 1e-6)
  assert.ok(Math.abs(sum.future.monthly401k - expK / 12) < 1e-6)
  assert.ok(Math.abs(sum.household.incomeMonthly - ((700 * 52) / 12 + (1650.4 * 26) / 12 + 125)) < 1e-6)

  const shared = H.decodeShare(H.encodeShare({
    v: 9,
    people: { you: H.cleanPerson(you, "you"), partner: H.cleanPerson(salaried, "partner") },
    items: [],
    future: fresh.future,
    settings: fresh.settings,
  }))
  assert.equal(shared.people.partner.income.payBasis, "salary")
  assert.equal(shared.people.partner.income.annualSalary, salary)
  assert.equal(shared.people.partner.income.hourlyWage, wage)
  assert.equal(shared.people.partner.income.hoursPerWeek, hours)
  assert.equal(shared.people.partner.income.payNet, 1650.4)
  assert.equal(shared.people.you.income.payBasis, "hourly")
  assert.equal(shared.people.you.income.annualSalary, 200000)
  assert.equal(H.yearly401kParts(shared.people.partner).emp, salary * (contrib / 100))
})

test("ledgers saved before salary mode load as hourly and keep their numbers", () => {
  const old = {
    v: 8,
    people: {
      you: {
        name: "You",
        income: {
          hourlyWage: 22.5,
          hoursPerWeek: 38,
          payCadence: "biweekly",
          payNet: 1400.25,
          contrib401kPct: 5,
          employerMatchPct: 2.5,
          supplementalMonthly: 50,
        },
      },
      partner: {
        name: "Jordan",
        income: {
          hourlyWage: 18,
          hoursPerWeek: 20,
          payCadence: "monthly",
          payNet: 900,
        },
      },
    },
    items: [],
    settings: { split: "income", customSplitYou: 60 },
  }
  const loaded = H.fromStored(JSON.parse(JSON.stringify(old)))
  assert.equal(loaded.people.you.income.payBasis, "hourly")
  assert.equal(loaded.people.you.income.annualSalary, null)
  assert.equal(loaded.people.you.income.hourlyWage, 22.5)
  assert.equal(loaded.people.you.income.hoursPerWeek, 38)
  assert.equal(loaded.people.you.income.payCadence, "biweekly")
  assert.equal(loaded.people.you.income.payNet, 1400.25)
  assert.equal(loaded.people.you.income.contrib401kPct, 5)
  assert.equal(loaded.people.you.income.employerMatchPct, 2.5)
  assert.equal(loaded.people.you.income.supplementalMonthly, 50)
  assert.equal(loaded.people.partner.income.payBasis, "hourly")
  assert.equal(loaded.people.partner.income.annualSalary, null)
  assert.equal(loaded.people.partner.income.hourlyWage, 18)
  assert.equal(loaded.people.partner.income.hoursPerWeek, 20)
  assert.equal(loaded.people.partner.income.payNet, 900)
  assert.equal(loaded.people.partner.name, "Jordan")
  assert.equal(loaded.settings.split, "income")
  const weekly = 22.5 * 38
  assert.equal(H.yearly401kParts(loaded.people.you).emp, weekly * 52 * 0.05)
  assert.equal(H.yearly401kParts(loaded.people.you).match, weekly * 52 * 0.025)
  assert.equal(H.grossYearly(loaded.people.you), weekly * 52)
  assert.equal(H.periodGross(loaded.people.you), (weekly * 52) / 26)
  assert.equal(H.personMonthlyIncome(loaded.people.you), (1400.25 * 26) / 12 + 50)
  assert.equal(H.yearly401kParts(loaded.people.partner).total, 0)

  const fromLink = H.decodeShare(H.encodeShare(old))
  assert.equal(fromLink.people.you.income.payBasis, "hourly")
  assert.equal(fromLink.people.you.income.annualSalary, null)
  assert.equal(fromLink.people.you.income.hourlyWage, 22.5)
  assert.equal(fromLink.people.you.income.payNet, 1400.25)
  assert.equal(fromLink.people.partner.income.payNet, 900)
  assert.equal(H.yearly401kParts(fromLink.people.you).emp, weekly * 52 * 0.05)

  const messy = H.cleanPerson({
    name: "Jordan",
    income: {
      payBasis: "Salary",
      hourlyWage: "18.50",
      hoursPerWeek: 32,
      annualSalary: "  48000.50 ",
      payCadence: "biweekly",
      payNet: "$1,450.33",
      contrib401kPct: 5,
      employerMatchPct: true,
      supplementalMonthly: "",
    },
  }, "partner")
  assert.equal(messy.income.payBasis, "hourly")
  assert.equal(messy.income.hourlyWage, 18.5)
  assert.equal(messy.income.hoursPerWeek, 32)
  assert.equal(messy.income.annualSalary, 48000.5)
  // payNet is sanitized with Number(), which does not accept a currency string. Same as before.
  assert.equal(messy.income.payNet, null)
  assert.equal(messy.income.employerMatchPct, null)
  assert.equal(messy.income.supplementalMonthly, null)
  messy.income.payBasis = "salary"
  const kept = H.cleanPerson(messy, "partner")
  assert.equal(kept.income.payBasis, "salary")
  assert.equal(kept.income.hourlyWage, 18.5)
  assert.equal(kept.income.hoursPerWeek, 32)
  assert.equal(kept.income.annualSalary, 48000.5)
  assert.equal(H.yearly401kParts(kept).emp, 48000.5 * 0.05)

  const legacy = H.fromLegacy({
    people: [
      { id: "p1", name: "You", income: { hourlyWage: 21, hoursPerWeek: 40, weeklyNet: 700, contrib401k: 10, supplementalMonthly: 0 } },
      { id: "p2", name: "Partner", income: { hourlyWage: 19, hoursPerWeek: 35, weeklyNet: 600, supplementalMonthly: 50 } },
    ],
    expenses: [],
    subscriptions: [],
  })
  assert.equal(legacy.people.you.income.payBasis, "hourly")
  assert.equal(legacy.people.you.income.annualSalary, null)
  assert.equal(legacy.people.you.income.hourlyWage, 21)
  assert.equal(legacy.people.you.income.payNet, 700)
  assert.equal(legacy.people.partner.income.payBasis, "hourly")
  assert.equal(legacy.people.partner.income.payNet, 600)
  assert.equal(H.yearly401kParts(legacy.people.you).emp, 21 * 40 * 52 * 0.1)
})

test("salary mode estimates take-home from salary + tax % when payNet is blank, and yields to actual payNet", () => {
  const est = incomePerson({
    payBasis: "salary",
    annualSalary: 58000,
    payCadence: "biweekly",
    payNet: null,
    contrib401kPct: 6,
    employerMatchPct: 3,
    supplementalMonthly: 200,
  })
  assert.equal(H.isEstimatedSalary(est), true)
  assert.equal(H.effectiveEstTaxPct(est), 22)
  // 58000 * (100 - 22 - 6) / 100 = 41760 / yr = 3480 / mo, plus 200 side income.
  assert.equal(H.personYearlyIncome(est), 41760 + 2400)
  assert.equal(H.personMonthlyIncome(est), 3480 + 200)
  assert.match(H.grossText(est), /Est\. take-home \$3,480 \/ mo \(22% tax\)/)
  const stub = H.paystubBreakdownHTML(est)
  assert.match(stub, /Estimated paystub/)
  assert.match(stub, /Est\. net \$1,606\.15 \(72%\)/)

  // Custom estTaxPct updates estimate; 0% is preserved and not coerced to default 22%.
  est.income.estTaxPct = 18
  assert.equal(H.effectiveEstTaxPct(est), 18)
  assert.ok(Math.abs(H.personYearlyIncome(est) - (58000 * 0.76 + 2400)) < 1e-6)
  est.income.estTaxPct = 0
  assert.equal(H.effectiveEstTaxPct(est), 0)
  assert.ok(Math.abs(H.personYearlyIncome(est) - (58000 * 0.94 + 2400)) < 1e-6)

  // Tax + 401(k) over 100% never produces negative take-home.
  est.income.estTaxPct = 80
  est.income.contrib401kPct = 30
  assert.equal(H.personYearlyIncome(est), 2400)

  // Entering an actual payNet overrides the estimate immediately.
  est.income.estTaxPct = 22
  est.income.contrib401kPct = 6
  est.income.payNet = 1700
  assert.equal(H.isEstimatedSalary(est), false)
  assert.equal(H.personYearlyIncome(est), 1700 * 26 + 2400)
  assert.doesNotMatch(H.grossText(est), /Est\. take-home/)
  assert.match(H.paystubBreakdownHTML(est), /Paystub breakdown/)

  // Clearing payNet to 0 or null returns to estimating from salary.
  est.income.payNet = 0
  assert.equal(H.isEstimatedSalary(est), true)
  assert.equal(H.personMonthlyIncome(est), 3480 + 200)

  // Switching back to hourly never estimates from annualSalary.
  est.income.payBasis = "hourly"
  assert.equal(H.isEstimatedSalary(est), false)
  assert.equal(H.personMonthlyIncome(est), 200)
  est.income.payBasis = "salary"

  // Sanitization clamps estTaxPct and keeps null for invalid inputs; share link round-trips estTaxPct (including 0).
  for (const bad of [null, undefined, "", "  ", false, true, NaN, Infinity]) {
    const c = H.cleanPerson({ income: { payBasis: "salary", annualSalary: 60000, estTaxPct: bad } }, "partner")
    assert.equal(c.income.estTaxPct, null)
    assert.equal(H.effectiveEstTaxPct(c), 22)
  }
  assert.equal(H.cleanPerson({ income: { estTaxPct: -10 } }, "partner").income.estTaxPct, 0)
  assert.equal(H.cleanPerson({ income: { estTaxPct: 140 } }, "partner").income.estTaxPct, 100)

  const fresh = H.defaultLedger()
  const you = H.cleanPerson(incomePerson({ payBasis: "hourly", payCadence: "weekly", payNet: 800 }), "you")
  const partner = H.cleanPerson(incomePerson({ payBasis: "salary", annualSalary: 60000, estTaxPct: 20, contrib401kPct: 5, payNet: null }), "partner")
  H.state.people = { you, partner }
  H.state.items = [{ id: "i1", kind: "expense", name: "Rent", amount: 2000, cadence: "monthly", owner: "you", category: "housing", note: "", dueDay: 1, paid: false }]
  H.state.future = fresh.future
  H.state.settings = Object.assign({}, fresh.settings, { split: "income" })
  const sum = H.summarize()
  // Partner estimated monthly: 60000 * 0.75 / 12 = 3750
  assert.ok(Math.abs(sum.people.partner.incomeMonthly - 3750) < 1e-6)
  assert.equal(sum.split.needsIncome, false)
  assert.ok(sum.split.fairPartner > 0)

  const shared = H.decodeShare(H.encodeShare({
    v: 10,
    people: {
      you,
      partner: H.cleanPerson(incomePerson({ payBasis: "salary", annualSalary: 60000, estTaxPct: 0, payNet: null }), "partner"),
    },
    items: [],
    future: fresh.future,
    settings: fresh.settings,
  }))
  assert.equal(shared.people.partner.income.estTaxPct, 0)
  assert.equal(H.effectiveEstTaxPct(shared.people.partner), 0)
  assert.equal(H.personMonthlyIncome(shared.people.partner), 5000)
})

