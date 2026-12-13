/* SOB core/ledger — the single source of financial truth.
   Every dashboard figure, statement and report must call these functions.
   Loan interest is a pure, stateless calculation: nothing is ever posted for it.
 */
(function (root, factory) {
  const deps = (typeof module === "object" && module.exports) ? require("./dates.js") : root.SOB.dates;
  const api = factory(deps);
  if (typeof module === "object" && module.exports) module.exports = api;
  else { root.SOB = root.SOB || {}; root.SOB.ledger = api; }
})(typeof self !== "undefined" ? self : this, function (dates) {
  const RESTORE_WINDOW_HOURS = 48;

  // All SOB decisions needed by the engines are now made (see POLICY_DEFAULTS / REPAYMENT_RULE); nothing here awaits SOB.

  /* --- policy: SOB-approved settings kept IN the ledger (db.policy), so they persist and are audited. Nothing here invents a rule:
     every default is either confirmed by SOB or an explicit, visible, changeable setting. --- */
  const POLICY_DEFAULTS = {
    // FINAL SOB rule: loan approval, exceptional security, void/reversal, manual financial adjustments and final profit/share-out posting ALWAYS need the Chairperson
    // (see commands.js GATED). Routine savings and loan repayments do not. requiredTypes can only ADD entry types to the Chairperson queue.
    approval: { requiredTypes: [], loanSecondApproval: true },
    // FINAL SOB rules: standard guideline up to 3x savings; guarantors back only the shortfall beyond the borrower's own qualification;
    // a repayment clears accumulated unpaid interest first and any remainder reduces principal (REPAYMENT_RULE, not a setting).
    loan: { guidelineMultiple: 3, guarantorPolicyStart: "2027-01-01" },   // SOB decision: the guarantor requirement begins on 1 Jan 2027; before that the 3x guideline is shown but no guarantor is required
    profit: { factors: [{ id: "LOAN_HOLDER_EXCLUSION", kind: "eligibility", name: "Members with an outstanding loan do not share in profit", approvedBy: "SOB (confirmed rule)", approvalRef: "SOB rules: loan-holders get no profit" }] }
  };
  const getPolicy = (db, key) => { const rec = ((db && db.policy) || []).find((p) => p.id === key) || {}; return Object.assign({}, POLICY_DEFAULTS[key] || {}, rec); };

  // Entries awaiting/failed second-person approval never count toward any figure.
  const isCounted = (t) => !t.voided && (t.approvalStatus === undefined || t.approvalStatus === "Approved");
  /* PERFORMANCE: while a screen or report is being worked out, indexed(db, fn) keeps one list of counted entries and groups it by loan and by member, so each
     per-loan or per-member question is answered without scanning the whole ledger again. The index lives only for that call (it is dropped even on an error), and is
     ignored if the ledger changes length meanwhile, so it can never serve stale figures to a later screen. Outside indexed() everything behaves exactly as before. */
  let SCOPE = null;
  const scopeFor = (db) => (SCOPE && SCOPE.arr === db.transactions && SCOPE.n === (db.transactions || []).length ? SCOPE : null);
  const activeTransactions = (db) => { const s = scopeFor(db); if (s) return s.active || (s.active = (db.transactions || []).filter(isCounted)); return (db.transactions || []).filter(isCounted); };
  const groupBy = (list, k) => { const m = new Map(); list.forEach((t) => { const g = m.get(t[k]); if (g) g.push(t); else m.set(t[k], [t]); }); return m; };
  const txOfLoan = (db, id) => { const s = scopeFor(db); if (!s) return activeTransactions(db).filter((t) => t.loanId === id); s.byLoan = s.byLoan || groupBy(activeTransactions(db), "loanId"); return s.byLoan.get(id) || []; };
  const txOfMember = (db, id) => { const s = scopeFor(db); if (!s) return activeTransactions(db).filter((t) => t.memberId === id); s.byMember = s.byMember || groupBy(activeTransactions(db), "memberId"); return s.byMember.get(id) || []; };
  function indexed(db, fn) { const prev = SCOPE; SCOPE = { arr: db.transactions, n: (db.transactions || []).length }; try { return fn(); } finally { SCOPE = prev; } }
  // Loans that are not (yet / any longer) booked never count toward outstanding or exposure.
  const NOT_BOOKED = ["Pending", "AwaitingApproval", "Approved", "Declined", "Reversed"];
  const activeLoans = (db) => (db.loans || []).filter((l) => !l.voided && !NOT_BOOKED.includes(l.status));

  function classifyTransaction(t) {
    const amt = Number(t.amount) || 0;
    switch (t.type) {
      case "Savings": return { savings: amt, loan: 0, profit: 0, cashflow: amt };
      case "Withdraw":
      case "Bank Charge": return { savings: -amt, loan: 0, profit: 0, cashflow: -amt };
      case "Profit": return { savings: amt, loan: 0, profit: amt, cashflow: amt };
      case "Loan Disbursement": return { savings: 0, loan: -amt, profit: 0, cashflow: -amt };
      case "Loan Repayment": return t.viaSavings ? { savings: -amt, loan: amt, profit: 0, cashflow: 0 } : { savings: 0, loan: amt, profit: 0, cashflow: amt };   // viaSavings = settled from the member's own savings: no cash moves
      // Group-level movements: they change cash, never a member's savings.
      // (CONFIRMED by SOB: the UGX 5,000 annual subscription is group income, separate from member savings.)
      case "Subscription": if (t.viaSavings) return { savings: -amt, loan: 0, profit: 0, cashflow: 0 };   // deducted from the member's savings at the share-out: group income, no cash moves
      // falls through
      case "Income": return { savings: 0, loan: 0, profit: 0, cashflow: amt };
      case "Expense": return { savings: 0, loan: 0, profit: 0, cashflow: -amt };
      case "Share-Out": return { savings: -amt, loan: 0, profit: 0, cashflow: -amt };
      // Approved offset of a member's savings against a historical loan: savings fall, no cash moves (the matching Historical Loan Repayment is its other half).
      case "Reserve Rounding": return { savings: -amt, loan: 0, profit: 0, cashflow: 0 };   // the part of a share-out below one note (UGX 1,000): leaves the member, goes to the General Reserve Fund; no cash moves
      case "Savings Offset": return { savings: -amt, loan: 0, profit: 0, cashflow: 0 };
      case "Interest":
      case "Penalty": return { savings: 0, loan: -amt, profit: 0, cashflow: 0 };
      default: return { savings: 0, loan: 0, profit: 0, cashflow: 0 };
    }
  }

  function withinRestoreWindow(record, nowMs) {
    const stamp = record.voidTimestamp || record.voidDate;
    if (!stamp) return false;
    const at = new Date(stamp).getTime();
    if (isNaN(at)) return false;
    return ((nowMs ?? dates.nowInEAT().getTime()) - at) <= RESTORE_WINDOW_HOURS * 3600 * 1000;
  }

  /* --- Loans: assignedMonthlyInterest is set per loan by Admin; SOB has no standard rate. --- */
  // A cleared loan stops accruing on the day it was cleared (otherwise "months to today" would revive its balance).
  /* ...but only from that day on: looked at as-at an EARLIER date the loan was still running, so interest runs to the as-at date. */
  const effectiveAsOf = (loan, asOf) => {
    const a = asOf || dates.todayISO();
    return (loan.status === "Cleared" && dates.isISO(loan.datePaidFull) && loan.datePaidFull < a) ? loan.datePaidFull : a;
  };
  /* SOB has NO grace period by default: interest runs from the first payout, month by month, until the loan is settled. A grace period counts ONLY when
     the Chairperson has authorised it on that loan (graceAuthorisedBy). Any stored graceMonths without that authorisation is ignored. */
  const loanGraceMonths = (loan) => (loan && loan.graceAuthorisedBy ? Number(loan.graceMonths) || 0 : 0);
  /* INTEREST LOCK: an authorised officer may lock interest on an active loan. A month that overlaps a lock period (from the lock date until the unlock date, or for as long as it stays locked)
     is not charged. Months before the lock stay charged; nothing recorded is rewritten. */
  const monthLocked = (loan, k) => {
    const locks = (loan && loan.interestLocks) || []; if (!locks.length) return false;
    const start = dates.addMonths(loan.date, k - 1), end = dates.addMonths(loan.date, k);
    return locks.some((l) => dates.isISO(l.from) && l.from < end && (!dates.isISO(l.to) || start < l.to));
  };
  const loanElapsedMonths = (loan, asOf) => dates.isISO(loan.date) ? Math.max(0, dates.monthsBetween(loan.date, effectiveAsOf(loan, asOf))) : 0;
  function loanMonthsAfterGrace(loan, asOf) {
    if (!dates.isISO(loan.date)) return 0;
    const elapsed = loanElapsedMonths(loan, asOf), g = loanGraceMonths(loan); let n = 0;
    for (let k = g + 1; k <= elapsed; k++) if (!monthLocked(loan, k)) n++;
    return n;
  }
  const loanInterestLocked = (loan) => ((loan && loan.interestLocks) || []).some((l) => !dates.isISO(l.to));
  /* REDUCING INTEREST (SOB rule from the financial year set in financial year 2027). From the day that year OPENS (read from the year's own
     opening date, never guessed) each full month of a loan is charged the same percentage as before (assigned interest / amount lent) on the PRINCIPAL STILL OWED at the START
     of that month. Months that began earlier, and interest already charged, never change. If that year has not opened yet, nothing changes. */
  const REDUCING_FROM_YEAR = 2027;
  const reducingFrom = (db, loan) => {
    if (!db || !loan || !dates.isISO(loan.date) || !(Number(loan.loanAmount) > 0)) return "";
    const y = REDUCING_FROM_YEAR, c = (db.yearCycles || []).find((x) => Number(x.year) === y);
    return c && dates.isISO(c.openedDate) ? c.openedDate : "";
  };
  /* principalPaidBefore(d) = principal repaid on or before day d (a payment made on the day a month starts already lowers that month). Fixed months stay fixed; later months use the principal left at their start. */
  function reducingInterest(loan, db, asOf, principalPaidBefore) {
    const from = reducingFrom(db, loan), fixed = Number(loan.assignedMonthlyInterest) || 0; if (!from) return null;
    const elapsed = loanElapsedMonths(loan, asOf), g = loanGraceMonths(loan), rate = fixed / Number(loan.loanAmount); let total = 0;
    for (let m = g + 1; m <= elapsed; m++) {
      if (monthLocked(loan, m)) continue;
      const start = dates.addMonths(loan.date, m - 1);
      total += start >= from ? Math.round(rate * Math.max(0, Number(loan.loanAmount) - principalPaidBefore(start))) : fixed;
    }
    return total;
  }
  const loanAccumulatedInterest = (loan, asOf, db, paidBefore) => {
    if (db && reducingFrom(db, loan)) {
      let st = null; const pb = paidBefore || ((d) => { st = st || walkAllocation(loan, db, asOf).steps; return st.filter((x) => x.date <= d).reduce((a, x) => a + x.principal, 0); });
      return reducingInterest(loan, db, asOf, pb);
    }
    return loanMonthsAfterGrace(loan, asOf) * (Number(loan.assignedMonthlyInterest) || 0);
  };
  const loanTotalPenalties = (loan, db) =>
    txOfLoan(db, loan.id).filter((t) => t.type === "Penalty").reduce((a, t) => a + Number(t.amount), 0);
  const loanPayable = (loan, asOf, db) =>
    Number(loan.loanAmount) + loanAccumulatedInterest(loan, asOf, db) + (db ? loanTotalPenalties(loan, db) : 0);
  const loanTotalRepaid = (loan, db) =>
    txOfLoan(db, loan.id).filter((t) => t.type === "Loan Repayment").reduce((a, t) => a + Number(t.amount), 0);
  const loanOutstanding = (loan, db, asOf) => loanPayable(loan, asOf, db) - loanTotalRepaid(loan, db);

  function memberSavings(db, memberId) {
    return txOfMember(db, memberId)
      .reduce((a, t) => a + classifyTransaction(t).savings, 0);
  }
  /* --- guarantees: the guarantor's own money committed to other people's loans. Committed savings stay in the account (they are still
     the guarantor's savings) but are NOT available to withdraw until released by repayments / clearance. --- */
  const guaranteeRemaining = (g) => Math.max(0, Number(g.amount) - Number(g.releasedAmount || 0));
  const liveGuarantee = (g) => g.status === "Active";
  const memberCommitted = (db, memberId) => (db.guarantees || []).filter((g) => g.guarantorId === memberId && liveGuarantee(g)).reduce((a, g) => a + guaranteeRemaining(g), 0);
  const memberAvailable = (db, memberId) => memberSavings(db, memberId) - memberCommitted(db, memberId);
  /* AS-AT views: what was true on a past date. A loan counts only from its disbursement day; a guarantee only from its commitment day and
     only for what repayments up to that day had not yet released (release rows carry the repayment's own date). */
  const activeLoansAsAt = (db, asOf) => activeLoans(db).filter((l) => !dates.isISO(l.date) || l.date <= asOf);
  function guaranteeRemainingAsOf(g, asOf) {
    if (g.status !== "Active" && g.status !== "Released") return 0;
    const from = g.dateCommitted || g.dateRequested || ""; if (from && from > asOf) return 0;
    const rel = (g.releases || []).filter((r) => !r.reversed);
    if (!rel.length) return g.status === "Active" ? guaranteeRemaining(g) : (g.dateReleased && g.dateReleased > asOf ? Number(g.amount) : 0);
    return Math.max(0, Number(g.amount) - rel.filter((r) => !r.date || r.date <= asOf).reduce((a, r) => a + Number(r.amount), 0));
  }
  const memberCommittedAsOf = (db, memberId, asOf) => (db.guarantees || []).filter((g) => g.guarantorId === memberId).reduce((a, g) => a + guaranteeRemainingAsOf(g, asOf), 0);
  const memberSavingsAsOf = (db, memberId, asOf) => txOfMember(db, memberId).filter((t) => t.date <= asOf).reduce((a, t) => a + classifyTransaction(t).savings, 0);
  /* VERIFIED SAVINGS (used for settling a loan from savings). The register records each member's savings for the current savings year only: deposits + profit - withdrawals since the
     last share-out. Balances brought forward from earlier years are NOT counted here, because the old share-out entries do not clear them and the register does not confirm them.
     The loan books and the member's lifetime position are unchanged; this only decides what may be offset against a loan. */
  const cycleStartAsOf = (db, asOf) => activeTransactions(db).filter((t) => t.type === "Share-Out" && t.date <= asOf).reduce((m, t) => (t.date > m ? t.date : m), "");
  const memberVerifiedSavingsAsOf = (db, memberId, asOf) => { const start = cycleStartAsOf(db, asOf); return activeTransactions(db).filter((t) => t.memberId === memberId && t.date <= asOf && t.date >= start && !((t.type === "Share-Out" || t.type === "Savings Offset") && t.date === start)).reduce((a, t) => a + classifyTransaction(t).savings, 0); };
  const memberPositionAsAt = (db, memberId, asOf) => { const savings = memberSavingsAsOf(db, memberId, asOf), committed = memberCommittedAsOf(db, memberId, asOf); return { savings, committed, available: savings - committed }; };
  const memberPosition = (db, memberId) => { const savings = memberSavings(db, memberId), committed = memberCommitted(db, memberId); return { savings, committed, available: savings - committed, withdrawable: Math.max(0, savings - committed) }; };

  /* --- FINAL SOB RULE for a partial repayment: accumulated UNPAID INTEREST is cleared first (then penalties), and ONLY THE REMAINDER reduces principal.
     Example: principal 1,000,000, unpaid interest 90,000, payment 300,000 -> interest 90,000, principal 210,000, remaining principal 790,000.
     Interest accrued AFTER a payment is still unpaid (repayments are walked in date order). This decides how much of each payment reduced PRINCIPAL, which is
     what releases guarantees; an interest-only payment releases nothing. Invariant: principalOutstanding + unpaidInterest + unpaidPenalties == loanOutstanding. --- */
  const REPAYMENT_RULE = "INTEREST_FIRST";
  const confirmedAllocation = () => REPAYMENT_RULE;
  function walkAllocation(loan, db, asOf) {
    const principal = Number(loan.loanAmount) || 0, e = effectiveAsOf(loan, asOf);
    const reps = txOfLoan(db, loan.id).filter((t) => t.type === "Loan Repayment" && t.date <= e).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
    const pens = txOfLoan(db, loan.id).filter((t) => t.type === "Penalty");
    let interestPaid = 0, principalPaid = 0, penaltiesPaid = 0; const steps = [];
    reps.forEach((t) => {
      let amt = Number(t.amount); const was = { i: interestPaid, p: principalPaid, n: penaltiesPaid };
      const interestDue = Math.max(0, loanAccumulatedInterest(loan, t.date, db, (d) => steps.filter((x) => x.date <= d).reduce((a, x) => a + x.principal, 0)) - interestPaid);
      const penDue = Math.max(0, pens.filter((x) => x.date <= t.date).reduce((a, x) => a + Number(x.amount), 0) - penaltiesPaid);
      const principalDue = Math.max(0, principal - principalPaid);
      [["interest", interestDue], ["pen", penDue], ["principal", principalDue]].forEach(([k, due]) => { const x = Math.min(amt, due); amt -= x; if (k === "interest") interestPaid += x; else if (k === "pen") penaltiesPaid += x; else principalPaid += x; });
      if (amt > 0) principalPaid += amt;                                     // overpayment is kept visible, never dropped
      steps.push({ entryId: t.id, date: t.date, amount: Number(t.amount), interest: interestPaid - was.i, penalties: penaltiesPaid - was.n, principal: principalPaid - was.p });
    });
    const accrued = loanAccumulatedInterest(loan, e, db, (d) => steps.filter((x) => x.date <= d).reduce((a, x) => a + x.principal, 0)), penTotal = pens.reduce((a, x) => a + Number(x.amount), 0);
    return { principal, steps, accruedInterest: accrued, penalties: penTotal, interestPaid, penaltiesPaid, principalPaid, unpaidInterest: Math.max(0, accrued - interestPaid), unpaidPenalties: Math.max(0, penTotal - penaltiesPaid), principalOutstanding: principal - principalPaid, totalRepaid: interestPaid + penaltiesPaid + principalPaid };
  }
  /* Principal reduction caused by each counted repayment (this, and only this, releases guarantees). */
  function loanRepaymentSplit(loan, db, asOf) {
    const w = walkAllocation(loan, db, asOf);
    return { status: "CONFIRMED", rule: REPAYMENT_RULE, steps: w.steps.map((x) => Object.assign({ possible: x.principal }, x)), totalPrincipal: w.principalPaid, totalPossible: w.principalPaid };
  }
  function loanInterestPosition(loan, db, asOf) {
    const w = walkAllocation(loan, db, asOf || dates.todayISO());
    return Object.assign({}, w, { allocation: REPAYMENT_RULE, allocationConfirmed: true, pending: false, unpaidInterestRange: { min: w.unpaidInterest, max: w.unpaidInterest } });
  }
  const memberHasOutstandingLoan = (db, memberId, asOf) =>
    activeLoans(db).some((l) => l.memberId === memberId && loanOutstanding(l, db, asOf) > 0);

  function computeGroupTotals(db, asOf) {
    let groupSavings = 0, profitEarned = 0;
    activeTransactions(db).forEach((t) => { const e = classifyTransaction(t); groupSavings += e.savings; profitEarned += e.profit; });
    const loans = activeLoans(db);
    return {
      groupSavings, profitEarned,
      loanDisbursed: loans.reduce((a, l) => a + Number(l.loanAmount), 0),
      loansOutstanding: loans.reduce((a, l) => a + loanOutstanding(l, db, asOf), 0)
    };
  }

  /* SOB boundary rule: on a share-out day D, the share-out, any withdrawal, the rounding to the reserve, the subscription taken at the share-out and a loan settled from savings
     belong to the year that is CLOSING; every other entry dated D belongs to the NEW year. A financial-year report must never carry a single line of the year before. */
  const settlesClosingYear = (t) => ["Share-Out", "Withdraw", "Reserve Rounding", "Savings Offset"].includes(t.type) || !!t.deductedAtShareOut || /^OFFSET\|/.test(String(t.sourceRef || ""));
  /* Filter by period, always derived from dates — years are a filter, never a storage boundary. */
  function inPeriod(t, p) {
    if (!p) return true;
    if (p.year && dates.yearOf(t.date) !== p.year) return false;
    if (p.quarter && dates.quarterOf(t.date) !== p.quarter) return false;
    if (p.from && t.date < p.from) return false;
    if (p.to && t.date > p.to) return false;
    if (p.fy) { const settle = settlesClosingYear(t);
      if (p.fyOpened && p.from === p.fyOpened && t.date === p.fyOpened && settle) return false;
      if (p.fyClosed && p.to === p.fyClosed && t.date === p.fyClosed && !settle) return false; }
    return true;
  }
  /* A financial-year period (p.fy) is INDEPENDENT: its running savings start at nothing on the first day and count only that year's own entries. Any other period keeps the lifetime running balance. */
  function memberLifetimeHistory(db, memberId, period) {
    let run = 0; const own = !!(period && period.fy);
    return txOfMember(db, memberId).slice()
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      .filter((t) => !own || inPeriod(t, period))
      .map((t) => { run += classifyTransaction(t).savings; return { ...t, runningSavings: run }; })
      .filter((t) => inPeriod(t, period));
  }

  /* SOB rule: a member normally qualifies mainly on their TOTAL savings, standard guideline up to 3x. It is a guideline, not a hard stop:
     a loan beyond it may continue when guarantors / approved security back the shortfall (see loans.assessLoan). */
  function loanEligibility(db, memberId) {
    const q = memberSavings(db, memberId), mult = Number(getPolicy(db, "loan").guidelineMultiple) || 3;
    return { qualifyingSavings: q, multiple: mult, maxLoan: mult * q };
  }
  /* Eligibility for distribution — the loan-exclusion rule IS confirmed, independent of the formula. */
  const eligibleForDistribution = (db, memberId, asOf) => !memberHasOutstandingLoan(db, memberId, asOf);

  return {
    RESTORE_WINDOW_HOURS, NOT_BOOKED, settlesClosingYear, effectiveAsOf, isCounted, activeTransactions, indexed, txOfLoan, txOfMember, activeLoans, classifyTransaction, withinRestoreWindow,
    loanGraceMonths, loanMonthsAfterGrace, loanInterestLocked, loanAccumulatedInterest, loanTotalPenalties, loanPayable, loanTotalRepaid, loanOutstanding,
    POLICY_DEFAULTS, getPolicy, confirmedAllocation, loanRepaymentSplit, REPAYMENT_RULE, guaranteeRemaining, liveGuarantee, memberCommitted, memberAvailable, memberPosition, loanInterestPosition,
    memberSavings, activeLoansAsAt, guaranteeRemainingAsOf, memberCommittedAsOf, memberSavingsAsOf, memberVerifiedSavingsAsOf, cycleStartAsOf, memberPositionAsAt, memberHasOutstandingLoan, computeGroupTotals, inPeriod, memberLifetimeHistory,
    loanEligibility, eligibleForDistribution
  };
});
