# Hearth

**Live app:** https://auxxed.github.io/hearth/

**Two ledgers, one house** — a local-first, privacy-first personal and household finance planner that runs entirely in your browser with no bank logins, no cloud accounts, and no servers.

## Use Cases

- **Couples & roommates splitting shared expenses**: Track individual and shared bills, customize split ratios (50/50, proportional to income, or custom), and see who owes what at a glance.
- **Debt payoff planning (Avalanche vs. Snowball)**: Model real multi-debt payoff timelines side-by-side, test extra monthly payments, and see total interest saved and exact payoff dates.
- **Household cashflow & savings projections**: Forecast monthly surplus, emergency fund targets, and long-term savings growth without handing your financial data to a third-party app.
- **Private cross-device snapshots**: Share or back up a budget state via compressed URL share links or CSV export—all data stays in your browser's `localStorage`.

## Highlights

- **100% client-side & offline-ready PWA**: Single HTML file (`index.html`), installable on mobile and desktop.
- **Exact financial math**: Guards against month-31 date rollovers, NaN/Infinity leaks, and floating-point drift in multi-year debt simulations.
- **Verified invariants**: Property-based oracle tests across 200+ randomized debt portfolios and Z3 formal proofs (`tests/verify_invariants.py`).

## Run Locally

```sh
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Tests & Verification

```sh
node --test tests/property_check.mjs
python3 tests/verify_invariants.py
```
