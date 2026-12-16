// Benchmark for Hearth pure math, formatting, debt simulation, and share codec.
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export function loadHearth() {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8")
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  let code = scripts[scripts.length - 1][1]
  // Expose internal pure functions for testing/benchmarking before IIFE closes.
  const expose = `
    globalThis.__HEARTH__ = {
      state, defaultLedger, cleanSettings, cleanPerson, cleanItems, cleanAccount, cleanFuture,
      fromStored, fromLegacy, encodeShare, decodeShare, fmt, fmtCompact, fmtShortK, ordinal,
      pctPair, monthlyOf, personMonthlyIncome, personYearlyIncome, grossYearly, periodGross, yearly401kParts,
      effectiveEstTaxPct, isEstimatedSalary, grossText, paystubBreakdownHTML, parseCheckList,
      fieldText, parseNum, futureValue, simulateDebtPayoff, goalETA, summarize, numOrNull, clamp
    };
  `
  const idx = code.lastIndexOf("})();")
  code = code.slice(0, idx) + expose + code.slice(idx)

  const dummyEl = () => ({
    innerHTML: "", textContent: "", value: "", className: "",
    addEventListener() {}, setAttribute() {}, removeAttribute() {}, getAttribute() { return null },
    contains() { return false }, querySelector() { return null }, querySelectorAll() { return [] },
    classList: { add() {}, remove() {}, toggle() {} },
    focus() {},
  })
  const store = new Map()
  globalThis.localStorage = {
    getItem: k => store.has(k) ? store.get(k) : null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
  }
  globalThis.window = {
    location: { hash: "", href: "https://example.com/" },
    addEventListener() {}, scrollTo() {},
  }
  globalThis.document = {
    activeElement: null,
    documentElement: dummyEl(),
    body: dummyEl(),
    getElementById: () => dummyEl(),
    addEventListener() {},
  }
  new Function(code)()
  return globalThis.__HEARTH__
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const H = loadHearth()
  function bench(name, fn, iters) {
    for (let i = 0; i < Math.min(20, iters); i++) fn()
    const t0 = performance.now()
    for (let i = 0; i < iters; i++) fn()
    const ms = (performance.now() - t0) / iters
    console.log(`${name.padEnd(34)}: ${ms.toFixed(4)} ms/op (${(ms * 1000).toFixed(1)} us/op)`)
  }

  bench("fmt(1234.56, 2) x 500", () => {
    let s = ""
    for (let i = 0; i < 500; i++) s = H.fmt(1234.56 + i, 2)
    return s
  }, 150)

  const loans = [
    { id: "l1", name: "Card A", kind: "other", balance: 12000, apr: 22.9, minPay: 280 },
    { id: "l2", name: "Auto", kind: "other", balance: 18500, apr: 6.5, minPay: 340 },
    { id: "l3", name: "Fed 1", kind: "federal", balance: 9500, apr: 5.5, minPay: 110 },
    { id: "l4", name: "Fed 2", kind: "federal", balance: 6200, apr: 4.99, minPay: 75 },
    { id: "l5", name: "Priv 1", kind: "private", balance: 14000, apr: 9.25, minPay: 180 },
    { id: "l6", name: "Card B", kind: "other", balance: 4800, apr: 19.5, minPay: 120 },
  ]
  bench("simulateDebtPayoff(6 loans, aval)", () => H.simulateDebtPayoff(loans, 250, "avalanche"), 1500)
  bench("simulateDebtPayoff(6 loans, snow)", () => H.simulateDebtPayoff(loans, 250, "snowball"), 1500)

  const ledger = H.defaultLedger()
  for (let i = 0; i < 100; i++) {
    ledger.items.push({ id: "x" + i, kind: i % 3 === 0 ? "expense" : "personal", name: "Item " + i, amount: 45 + i, cadence: "monthly", owner: i % 2 ? "you" : "partner", category: "other", note: "", dueDay: (i % 28) + 1, paid: i % 2 === 0 })
  }
  H.state.items = ledger.items
  bench("summarize(107 items)", () => H.summarize(), 3000)

  const data = { v: 10, people: ledger.people, items: ledger.items, future: ledger.future, settings: ledger.settings }
  const enc = H.encodeShare(data)
  bench("encodeShare(107 items)", () => H.encodeShare(data), 1500)
  bench("decodeShare(107 items)", () => H.decodeShare(enc), 1500)
}
