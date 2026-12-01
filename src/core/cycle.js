/* SOB core/cycle — annual subscription, year cycles and the December share-out.
   Confirmed: UGX 5,000 annual subscription (group income, never part of savings); FULL savings withdrawn in December for EVERY member,
   including members with an outstanding loan (the loan stays separately payable); members with an outstanding loan are NOT eligible
   for PROFIT distribution; history is never deleted at share-out.
   A guarantor's savings committed to an unpaid loan are recognised FIRST: only the AVAILABLE part is withdrawn; the committed part stays in the account
   until repayments release it. Profit is distributed by core/profit.js (proportional to savings + SOB-approved factors). */
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const api = factory(isNode ? require("./dates.js") : root.SOB.dates, isNode ? require("./ledger.js") : root.SOB.ledger, isNode ? require("./governance.js") : root.SOB.gov, isNode ? require("./loans.js") : root.SOB.loans, isNode ? require("./profit.js") : root.SOB.profit);
  if (isNode) module.exports = api; else { root.SOB = root.SOB || {}; root.SOB.cycle = api; }
})(typeof self !== "undefined" ? self : this, function (dates, L, G, LN, P) {
  const NOTE = 1000;   // a member is paid whole notes: what is left below UGX 1,000 goes to the General Reserve Fund (SOB decision, 1 Dec 2026)
  const SUBSCRIPTION_AMOUNT = 5000;   // the starting amount; the Administrator can change it (setSubscriptionPolicy), and every figure below follows the policy
  /* THE SUBSCRIPTION POLICY: amount and when it is taken. shareout = taken at the share-out (default); firstDeposit = taken from the member's first savings deposit of the financial year;
     separate = paid by the member as its own payment. In every case, whatever is still unpaid at the share-out is taken from the savings then (never below zero, the rest shown as outstanding). */
  const TIMINGS = { shareout: "At the share-out", firstDeposit: "On the first savings deposit of the financial year", separate: "As a separate subscription payment" };
  const POLICY_ID = "subscription-policy";
  function subscriptionPolicy(db) { const r = ((db && db.policy) || []).find((p) => p.id === POLICY_ID) || {}, a = Math.round(Number(r.amount)); return { amount: a > 0 ? a : SUBSCRIPTION_AMOUNT, timing: TIMINGS[r.timing] ? r.timing : "shareout", timings: TIMINGS, updatedBy: r.updatedBy || "", updatedDate: r.updatedDate || "" }; }
  const subAmount = (db) => subscriptionPolicy(db).amount;
  function setSubscriptionPolicy(db, ctx, a) {
    G.require(ctx, "policy.manage"); a = a || {}; const was = subscriptionPolicy(db), amount = Math.round(Number(a.amount == null ? was.amount : a.amount)), timing = a.timing || was.timing;
    if (!(amount >= 1000 && amount <= 1000000)) throw new Error("INVALID: the subscription must be between UGX 1,000 and UGX 1,000,000"); if (!TIMINGS[timing]) throw new Error("INVALID: choose when the subscription is taken");
    const policy = (db.policy = db.policy || []); let r = policy.find((p) => p.id === POLICY_ID); if (!r) policy.push((r = { id: POLICY_ID }));
    Object.assign(r, { amount, timing, updatedBy: ctx.by, updatedDate: ctx.today });
    G.audit(db, ctx, "SubscriptionPolicy", POLICY_ID, "Subscription policy changed", { amount: was.amount, timing: was.timing }, { amount, timing }, a.reason || ""); return subscriptionPolicy(db);
  }

  /* --- subscriptions --- */
  const subscriptionEntry = (db, memberId, year) =>
    L.activeTransactions(db).find((t) => t.type === "Subscription" && t.memberId === memberId && Number(t.forYear) === Number(year));
  function recordSubscription(db, ctx, memberId, year, date) {
    G.require(ctx, "subscription.record");
    if (subscriptionEntry(db, memberId, year)) throw new Error("ALREADY_PAID: subscription " + year + " for " + memberId);
    return G.createEntry(db, ctx, { date: date || ctx.today, memberId, amount: subAmount(db), type: "Subscription", purpose: "Annual subscription " + year, forYear: Number(year) });
  }
  function subscriptionCompliance(db, year) {
    const members = db.members.filter((m) => m.status !== "Inactive");
    const paid = members.filter((m) => subscriptionEntry(db, m.id, year));
    const amt = subAmount(db); return { year: Number(year), amount: amt, expected: members.length * amt, collected: paid.length * amt,
      paid: paid.map((m) => m.id), unpaid: members.filter((m) => !paid.includes(m)).map((m) => m.id) };
  }

  /* timing = firstDeposit: the member's first savings deposit of the financial year pays the subscription, taken from the savings (only what the savings can cover; the rest stays outstanding) */
  function afterDeposit(db, ctx, entry) {
    if (!entry || entry.type !== "Savings" || subscriptionPolicy(db).timing !== "firstDeposit") return null;
    const FYM = (typeof module === "object" && module.exports) ? require("./fy.js") : root.SOB.fy, tb = FYM.table(db); if (!tb.length) return null;
    const year = FYM.yearOfDate(db, entry.date); if (!year || subscriptionEntry(db, entry.memberId, year)) return null;
    const take = Math.min(subAmount(db), Math.max(0, L.memberPosition(db, entry.memberId).withdrawable)); if (take <= 0) return null;
    return G.createEntry(db, ctx, { date: entry.date, memberId: entry.memberId, amount: take, type: "Subscription", viaSavings: true, deductedAtFirstDeposit: true, forYear: year, purpose: "Annual subscription " + year + " (taken from the first deposit)" + (take < subAmount(db) ? ": part, UGX " + (subAmount(db) - take) + " still outstanding" : "") });
  }

  /* --- year cycles (lifetime history is never partitioned: a cycle is a status record over the same ledger) --- */
  function ensureCycle(db, year, openedDate) {
    db.yearCycles = db.yearCycles || [];
    let c = db.yearCycles.find((x) => x.year === Number(year));
    /* A year begins the day the previous year's share-out was held (never an assumed 1 January); only the very first year falls back to 1 January. */
    const prev = db.yearCycles.filter((x) => x.year < Number(year) && x.closedDate).sort((a, b) => b.year - a.year)[0];
    if (!c) { c = { year: Number(year), status: "Open", openedDate: openedDate || (prev && prev.closedDate) || year + "-01-01", closedDate: null, shareOutId: null }; db.yearCycles.push(c); }
    return c;
  }

  /* --- December share-out --- */
  function previewShareOut(db, year, asOf) {
    year = Number(year);
    const rows = db.members.filter((m) => m.status !== "Inactive").map((m) => {
      const pos = L.memberPosition(db, m.id);
      const owing = L.activeLoans(db).filter((l) => l.memberId === m.id).reduce((a, l) => a + Math.max(0, L.loanOutstanding(l, db, asOf)), 0);
      const hasLoan = owing > 0;
      /* The outstanding guarantee is recognised FIRST: only what is genuinely available after it may be withdrawn; the committed part stays in the account. */
      const action = pos.savings <= 0 ? "NONE" : pos.withdrawable <= 0 ? "RETAIN_COMMITTED" : pos.committed > 0 ? "WITHDRAW_AVAILABLE" : "WITHDRAW_FULL";
      /* THE ANNUAL SUBSCRIPTION: every active member owes it for the year, new members too. Whoever has not already paid it is charged at the share-out, taken from the savings they
         are about to withdraw (never from savings committed to a guarantee, and never below zero). Whatever cannot be taken is shown as unpaid, never hidden. */
      const subDue = subscriptionEntry(db, m.id, year) ? 0 : subAmount(db), subTake = Math.min(subDue, Math.max(0, pos.withdrawable)), exact = Math.max(0, pos.withdrawable) - subTake, payout = Math.floor(exact / NOTE) * NOTE, rounding = exact - payout;
      return { memberId: m.id, name: m.name, savings: pos.savings, committed: pos.committed, available: pos.available, withdraw: payout, roundingToReserve: rounding, grossWithdraw: pos.withdrawable, subscriptionDue: subDue, subscriptionDeducted: subTake, subscriptionUnpaid: subDue - subTake, retained: pos.savings > 0 ? pos.savings - pos.withdrawable : 0,
        outstandingLoan: owing, eligibleForProfit: !hasLoan, savingsAction: action, guaranteeAtRisk: pos.committed, profit: "see Profit distribution" };
    });
    const draws = rows.filter((r) => (r.withdraw > 0 || r.roundingToReserve > 0) && r.savingsAction !== "NONE"), subs = rows.filter((r) => r.subscriptionDeducted > 0);
    return { year: Number(year), rows,
      totals: { withdrawable: draws.reduce((a, r) => a + r.withdraw, 0), roundingToReserve: rows.reduce((a, r) => a + r.roundingToReserve, 0), subscriptionsDeducted: subs.reduce((a, r) => a + r.subscriptionDeducted, 0), subscriptionsDeductedCount: subs.length, subscriptionsUnpaid: rows.reduce((a, r) => a + r.subscriptionUnpaid, 0), subscriptionsUnpaidCount: rows.filter((r) => r.subscriptionUnpaid > 0).length,
        withdrawableByLoanHolders: draws.filter((r) => r.outstandingLoan > 0).reduce((a, r) => a + r.withdraw, 0),
        committedRetained: rows.reduce((a, r) => a + r.retained, 0),
        guaranteesAtRisk: rows.filter((r) => r.committed > 0).length,
        eligibleMembers: rows.filter((r) => r.eligibleForProfit).length, excludedMembers: rows.filter((r) => !r.eligibleForProfit).length } };
  }
  /* STEP 1 OF THE WIZARD: what could affect the share-out. critical = stops it unless an authorised officer gives a reason; warning = shown, does not stop; info = for the officer to know.
     Each issue names the members it concerns, so nothing is hidden in a total. Reads only: nothing is posted. */
  function validateShareOut(db, year, asOf) {
    year = Number(year); const issues = [], add = (level, code, text, ids) => issues.push({ level, code, text, memberIds: ids || [], count: (ids || []).length });
    const cyc = (db.yearCycles || []).find((c) => c.year === year), live = (db.members || []).filter((m) => m.status !== "Inactive");
    if (cyc && cyc.status !== "Open") add("critical", "YEAR_CLOSED", "Financial Year " + year + " is already closed.");
    if ((db.shareOutEvents || []).some((e) => e.year === year)) add("critical", "ALREADY_EXECUTED", "The share-out for " + year + " has already been executed. It can only be done once.");
    if (!live.length) add("critical", "NO_MEMBERS", "There are no active members to share out to.");
    if (asOf && String(asOf).slice(5, 7) !== "12") add("critical", "NOT_DECEMBER", "The share-out date is not in December. A reason is needed to go ahead.");
    const pend = (db.approvalRequests || []).filter((r) => r.status === "Pending" && r.command !== "executeShareOut");;   /* the share-out's own approval request is not an "outstanding" one */
    if (pend.length) add("critical", "PENDING_APPROVALS", pend.length + " request(s) still wait for the Chairperson's approval: " + pend.slice(0, 5).map((r) => r.summary || r.label || r.command).join("; ") + (pend.length > 5 ? "; …" : "") + ". Clear them first so they are not left out.");
    const preLoans = (db.loans || []).filter((l) => ["Pending", "AwaitingApproval", "Approved"].includes(l.status)); if (preLoans.length) add("warning", "LOANS_NOT_PAID_OUT", preLoans.length + " loan(s) are applied for or approved but not yet paid out.", preLoans.map((l) => l.memberId));
    const noName = live.filter((m) => !String(m.name || "").trim()); if (noName.length) add("critical", "MISSING_NAME", noName.length + " member(s) have no name.", noName.map((m) => m.id));
    const noPhone = live.filter((m) => !String(m.phone || "").trim()); if (noPhone.length) add("warning", "MISSING_PHONE", noPhone.length + " member(s) have no phone number, so no message can be sent to them.", noPhone.map((m) => m.id));
    const neg = live.filter((m) => L.memberPosition(db, m.id).savings < 0); if (neg.length) add("critical", "NEGATIVE_BALANCE", neg.length + " member(s) have savings below zero. Correct the records first.", neg.map((m) => m.id));
    const pv = previewShareOut(db, year, asOf || (db.today || undefined));
    const loan = pv.rows.filter((r) => r.outstandingLoan > 0); if (loan.length) add("info", "LOANS_OUTSTANDING", loan.length + " member(s) still owe a loan (UGX " + Math.round(loan.reduce((a, r) => a + r.outstandingLoan, 0)).toLocaleString("en-US") + "). They are paid their savings; the loan stays payable; they get no profit share.", loan.map((r) => r.memberId));
    const guar = pv.rows.filter((r) => r.committed > 0); if (guar.length) add("warning", "GUARANTORS", guar.length + " member(s) guarantee a loan: UGX " + Math.round(guar.reduce((a, r) => a + r.retained, 0)).toLocaleString("en-US") + " stays in their accounts until repayments release it.", guar.map((r) => r.memberId));
    const unpaid = pv.rows.filter((r) => r.subscriptionDue > 0); if (unpaid.length) add("info", "SUBSCRIPTIONS_UNPAID", unpaid.length + " member(s) have not paid the subscription: UGX " + Math.round(unpaid.reduce((a, r) => a + r.subscriptionDeducted, 0)).toLocaleString("en-US") + " will be taken from their savings.", unpaid.map((r) => r.memberId));
    const short = pv.rows.filter((r) => r.subscriptionUnpaid > 0); if (short.length) add("warning", "SUBSCRIPTION_SHORT", short.length + " member(s) cannot cover the whole subscription; the rest (UGX " + Math.round(short.reduce((a, r) => a + r.subscriptionUnpaid, 0)).toLocaleString("en-US") + ") is recorded as outstanding.", short.map((r) => r.memberId));
    const rank = { critical: 0, warning: 1, info: 2 }; issues.sort((a, b) => rank[a.level] - rank[b.level]);
    return { year, asOf: asOf || null, issues, critical: issues.filter((i) => i.level === "critical").length, warnings: issues.filter((i) => i.level === "warning").length, canContinue: !issues.some((i) => i.level === "critical") };
  }
  /* STEP 6: the completion summary, read from the recorded share-out (so it can be shown again later) */
  function completionSummary(db, year) {
    const ev = (db.shareOutEvents || []).find((e) => e.year === Number(year)); if (!ev) return null;
    const sum = (a, k) => (a || []).reduce((t, x) => t + (Number(x[k]) || 0), 0);
    return { year: Number(year), date: ev.date, executedBy: ev.executedBy, membersProcessed: (ev.entries || []).length, totalSavingsPaid: ev.totalWithdrawn || 0, subscriptionsDeducted: sum(ev.subscriptions, "amount"), subscriptionsDeductedCount: (ev.subscriptions || []).length,
      roundedToReserve: ev.reserveRoundingTotal || 0, guaranteedRetained: sum(ev.retainedCommitted, "retained"), guaranteedRetainedCount: (ev.retainedCommitted || []).length, loanHolders: ev.loanHolders || [], excludedFromProfit: ev.loanHolders || [],
      subscriptionsOutstanding: sum(ev.subscriptionsUnpaid, "unpaid"), exceptions: [].concat((ev.subscriptionsUnpaid || []).map((x) => ({ memberId: x.memberId, text: "Subscription still owing: UGX " + Math.round(x.unpaid).toLocaleString("en-US") })), (ev.retainedCommitted || []).map((x) => ({ memberId: x.memberId, text: "Guarantee: UGX " + Math.round(x.retained).toLocaleString("en-US") + " stays in the account" })), (ev.loanHolders || []).map((x) => ({ memberId: x, text: "Loan still owed; no profit share" }))) };
  }
  function executeShareOut(db, ctx, year, o) {
    G.require(ctx, "shareout.execute"); o = o || {}; year = Number(year);
    const date = o.date || ctx.today;
    const cycle = ensureCycle(db, year);
    if (cycle.status !== "Open") throw new Error("YEAR_CLOSED: " + year + " already closed");
    if ((db.shareOutEvents || []).some((e) => e.year === year)) throw new Error("ALREADY_EXECUTED: " + year);
    if (!dates.isISO(date) || dates.yearOf(date) !== year) throw new Error("INVALID: share-out date must fall in " + year);
    if (date.slice(5, 7) !== "12" && !(o.force && o.reason)) throw new Error("OUTSIDE_DECEMBER: share-out is a December event (force requires a reason)");
    const pv = previewShareOut(db, year, date);
    const event = { id: G.uid("SHO"), year, date, executedBy: ctx.by, entries: [], profit: { status: "SEPARATE", note: "Profit is distributed only through the Chairperson-approved profit distribution" }, loanHolders: pv.rows.filter((r) => r.outstandingLoan > 0).map((r) => r.memberId) };
    /* 1) the subscription, from the savings each member is about to withdraw; it is group income and it belongs to the year that is closing */
    event.subscriptions = [];
    pv.rows.filter((r) => r.subscriptionDeducted > 0).forEach((r) => {
      const t = G.createEntry(db, ctx, { date, memberId: r.memberId, amount: r.subscriptionDeducted, type: "Subscription", viaSavings: true, deductedAtShareOut: true, forYear: year, purpose: "Annual subscription " + year + (r.subscriptionUnpaid ? " (part: UGX " + r.subscriptionUnpaid + " still unpaid)" : "") + " - deducted from savings at the share-out", shareOutId: event.id });
      event.subscriptions.push({ memberId: r.memberId, amount: r.subscriptionDeducted, unpaid: r.subscriptionUnpaid, entryId: t.id });
    });
    event.subscriptionsUnpaid = pv.rows.filter((r) => r.subscriptionUnpaid > 0).map((r) => ({ memberId: r.memberId, unpaid: r.subscriptionUnpaid }));
    /* 2) the share-out itself: what is left of the withdrawable savings */
    pv.rows.filter((r) => r.withdraw > 0 && ["WITHDRAW_FULL", "WITHDRAW_AVAILABLE"].includes(r.savingsAction)).forEach((r) => {
      const t = G.createEntry(db, ctx, { date, memberId: r.memberId, amount: r.withdraw, type: "Share-Out", purpose: "December share-out " + year + (r.subscriptionDeducted ? " (after the UGX " + r.subscriptionDeducted + " subscription)" : "") + (r.retained ? " (UGX " + r.retained + " stays committed to guarantees)" : ""), shareOutId: event.id });
      event.entries.push({ memberId: r.memberId, savingsWithdrawn: r.withdraw, committedRetained: r.retained, entryId: t.id });
    });
    /* 3) whole notes only: what is left below UGX 1,000 leaves the member and goes to the General Reserve Fund, with its own entry and a reserve record (never hidden from the audit trail) */
    event.reserveRounding = [];
    pv.rows.filter((r) => r.roundingToReserve > 0 && ["WITHDRAW_FULL", "WITHDRAW_AVAILABLE"].includes(r.savingsAction)).forEach((r) => {
      const t = G.createEntry(db, ctx, { date, memberId: r.memberId, amount: r.roundingToReserve, type: "Reserve Rounding", purpose: "Under UGX " + NOTE.toLocaleString("en-US") + " left after paying whole notes: to the General Reserve Fund", forYear: year });
      event.reserveRounding.push({ memberId: r.memberId, amount: r.roundingToReserve, entryId: t.id });
    });
    event.reserveRoundingTotal = event.reserveRounding.reduce((a, e) => a + e.amount, 0);
    if (event.reserveRoundingTotal > 0) { const rid = G.uid("RSV"); (db.reserveFund = db.reserveFund || []).push({ id: rid, kind: "ROUNDING", date, amount: event.reserveRoundingTotal, evidence: "Share-out " + year + " (" + event.reserveRounding.length + " member(s))", reason: "Amounts under UGX " + NOTE.toLocaleString("en-US") + " left after paying whole notes", fyYear: year, postedYear: year, requestedBy: ctx.by, authorisedBy: ctx.approvedBy || null, createdAt: ctx.now, source: "Share-out rounding" });
      event.reserveRecordId = rid; G.audit(db, ctx, "ReserveFund", rid, "Share-out rounding to reserve", null, { amount: event.reserveRoundingTotal, members: event.reserveRounding.length }, "Share-out " + year); }
    event.retainedCommitted = pv.rows.filter((r) => r.retained > 0).map((r) => ({ memberId: r.memberId, retained: r.retained }));
    event.totalWithdrawn = event.entries.reduce((a, e) => a + e.savingsWithdrawn, 0);
    (db.shareOutEvents = db.shareOutEvents || []).push(event);
    Object.assign(cycle, { status: "Closed", closedDate: date, shareOutId: event.id });
    ensureCycle(db, year + 1, date); // the next financial year begins on the share-out day itself (entries other than the share-out belong to it); nothing is deleted
    G.audit(db, ctx, "YearCycle", String(year), "Share-out executed and year closed" + (o.overrideReason ? " (checks overridden: " + o.overrideReason + ")" : ""), { status: "Open" }, { status: "Closed", totalWithdrawn: event.totalWithdrawn, subscriptionsDeducted: pv.totals.subscriptionsDeducted, subscriptionsUnpaid: pv.totals.subscriptionsUnpaidCount, loanHolders: event.loanHolders.length, committedRetained: pv.totals.committedRetained }, o.reason);
    return event;
  }
  function distributeProfit(db, ctx, a) { return P.distribute(db, ctx, a); }

  return { SUBSCRIPTION_AMOUNT, NOTE, TIMINGS, subscriptionPolicy, setSubscriptionPolicy, afterDeposit, subscriptionEntry, recordSubscription, subscriptionCompliance, ensureCycle, previewShareOut, validateShareOut, completionSummary, executeShareOut, distributeProfit };
});
