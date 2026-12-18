# Hearth

I built this so two people can plan a household without a bank login or an account. You each get a ledger. Shared bills sit in the middle. The page adds it up and shows what is left.

**Open it:** https://auxxed.github.io/hearth/

The pictures are a fresh open of the app, phone-sized, with the built-in starter data. The names are You and Partner. The bills are still $0. The Future tab shows the four placeholder goals that ship with the page.

<p>
  <img src="docs/screenshots/together.png" alt="Together view. Left over is $0, and the starter bills are still empty." width="240">
  <img src="docs/screenshots/you.png" alt="You tab, with household bills for rent, utilities, and internet." width="240">
</p>
<p>
  <img src="docs/screenshots/people.png" alt="You and Partner cards, both at $0, and the split section underneath." width="240">
  <img src="docs/screenshots/future.png" alt="Future tab with the starter savings goals." width="240">
</p>

This is a planning scratchpad, not financial, tax, or investment advice.

## Add it to your home screen

The whole app is one web page. You can pin that page to your phone.

### iPhone

1. Open https://auxxed.github.io/hearth/ in Safari.
2. Tap the Share button.
3. Scroll the share sheet and tap **Add to Home Screen**.
4. Tap **Add**.

### Android

1. Open https://auxxed.github.io/hearth/ in Chrome.
2. Tap the three-dot menu.
3. Tap **Install app**, or **Add to Home screen** if that is the label you see.
4. Confirm.

## Your numbers stay in this browser

Hearth does not upload anything. It saves the ledger in this browser's local storage, on this device only. Clear the site data, or use a private window, and the numbers are gone.

To keep a copy, scroll to the bottom of the page:

- **Back up** saves a `hearth-backup-YYYY-MM-DD.json` file. On a phone it may hand you the share sheet instead of a download.
- **Restore** loads that file back in.
- **Export CSV** writes the bill list as `hearth-ledger-YYYY-MM-DD.csv`.
- **Share link** copies a URL with the ledger inside the link, so you can open the same numbers on another phone. Anyone who has the link can read it, so treat it like the backup file.

## What you can do with it

- Split rent, utilities, and groceries, and see who is covering more of the house. Leave bills on whoever pays them, split 50/50, split by take-home, or set your own percent.
- Enter each person's pay as an hourly wage and hours, or as an annual salary. Leave the paycheck blank and Hearth estimates take-home from the salary.
- Keep personal costs (phone, car, insurance) and subscriptions out of that split. They still count in that person's own net.
- On Future, jot down cash, retirement accounts, and debts for each person, plus shared savings goals. If you add a loan with a balance, an APR, and a minimum payment, you can compare avalanche and snowball payoff.
- The four starter goals (emergency fund, house down payment, wedding, family) are placeholders. Rename them, change the amounts, or delete them.

## Run it on your computer

```sh
python3 -m http.server 8000
```

Then open http://localhost:8000. The app is `index.html`.

## Tests

```sh
node --test tests/property_check.mjs
python3 tests/verify_invariants.py
```

The node tests check the payoff math against a lot of random loan sets. The Python script checks a few split and payoff invariants with Z3. It needs the `z3-solver` package.
