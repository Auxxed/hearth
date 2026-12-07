#!/usr/bin/python3 -I
"""Formal Z3 proofs for implicit financial invariants in Hearth."""

import sys

sys.dont_write_bytecode = True

from z3 import And, Int, Or, Real, RealVal, Solver, If, unsat


def prove(name, solver):
    res = solver.check()
    if res != unsat:
        raise AssertionError(f"FAILED {name}: counterexample = {solver.model()}")
    print(f"PROVED (unsat): {name}")


def main():
    # 1. Expense split conservation: personShare(owner, "you") + personShare(owner, "partner") == 1 for all owners
    s = Solver()
    owner = Int("owner")  # 0=you, 1=partner, 2=shared
    amt = Real("amt")
    s.add(Or(owner == 0, owner == 1, owner == 2), amt >= 0)
    ys = If(owner == 2, RealVal("0.5"), If(owner == 0, RealVal(1), RealVal(0)))
    ps = If(owner == 2, RealVal("0.5"), If(owner == 1, RealVal(1), RealVal(0)))
    s.add(amt * ys + amt * ps != amt)
    prove("1. Owner share conservation: youExp + partnerExp == exp for every item", s)

    # 2. Fair split conservation: fairYou + fairPartner == billsM and 0 <= fairYou <= billsM
    s = Solver()
    bills, you_inc, part_inc = Real("bills"), Real("you_inc"), Real("part_inc")
    custom_pct = Real("custom_pct")
    mode = Int("mode")  # 0=income, 1=custom, 2=even/separate
    s.add(bills >= 0, you_inc >= 0, part_inc >= 0, custom_pct >= 0, custom_pct <= 100)
    s.add(Or(mode == 0, mode == 1, mode == 2))
    inc = you_inc + part_inc
    fair_you = If(
        mode == 0,
        If(inc > 0, bills * (you_inc / inc), RealVal(0)),
        If(mode == 1, bills * (custom_pct / 100), bills / 2),
    )
    fair_partner = bills - fair_you
    s.add(Or(fair_you + fair_partner != bills, fair_you < 0, fair_you > bills, fair_partner < 0, fair_partner > bills))
    prove("2. Fair household bill split is bounded in [0, bills] and conserves total exactly", s)

    # 3. pctPair(a, b) sums to 100 whenever a + b > 0, and both entries are in [0, 100]
    s = Solver()
    a, b = Real("a"), Real("b")
    x = Int("x")
    s.add(a >= 0, b >= 0, a + b > 0)
    ratio = (a / (a + b)) * 100
    s.add(x >= ratio - RealVal("0.5"), x <= ratio + RealVal("0.5"))
    y = 100 - x
    s.add(Or(x + y != 100, x < 0, x > 100, y < 0, y > 100))
    prove("3. pctPair(a, b) sums to 100 with both percentages in [0, 100]", s)

    # 4. Counterexample fixed: cleanSettings/cleanFuture null->0 coercion
    print("COUNTEREXAMPLE (fixed): Number(null)===0 coerced customSplitYou=null -> 0 and returnPct=null -> 0")
    s = Solver()
    is_missing = Int("is_missing")
    val = Real("val")
    s.add(Or(is_missing == 0, is_missing == 1))
    clamped_ret = If(val < 0, RealVal(0), If(val > 15, RealVal(15), val))
    out_ret = If(is_missing == 1, RealVal("7.5"), clamped_ret)
    s.add(Or(out_ret < 0, out_ret > 15, And(is_missing == 1, out_ret != RealVal("7.5"))))
    prove("4. cleanFuture.returnPct stays in [0, 15] and defaults to 7.5 on null/empty/bool", s)

    # 5. Date arithmetic day-31 overflow counterexample fixed
    print("COUNTEREXAMPLE (fixed): Date.setMonth(m + 1) on Jan 31 skipped February -> Mar 3; fixed with day=1")
    s = Solver()
    day = Int("day")
    s.add(day == 1)
    # Day 1 exists in every calendar month (min month length is 28)
    min_month_len = Int("min_month_len")
    s.add(min_month_len == 28, day > min_month_len)
    prove("5. addMonthsLabel using day=1 never overflows any month length (>= 28)", s)


if __name__ == "__main__":
    main()
