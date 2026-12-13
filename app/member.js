/* SOB member experience — phone-first. Everything a member sees is derived from the member's own slice of the ledger (the server never sends more).
   Colours always mean the same thing: green = available, amber = held for guarantees, coral = loan owed, blue = interest, teal = profit. */
window.SOBMember = function (E) {
  const { h, ugx, num, badge, Table, Modal, Form, toast, Icon, fdate, pct, Hero, StackBar, Progress, Section, Row, List, Empty, Banner, Chips, Confirm, Field } = window.SOBUI;
  const { st, act, commit, render, today, printReport, downloadReport, go, printAccount, openStatement, grow } = E, S = window.SOB, L = S.ledger, LN = S.loans, R = S.reports, D = S.dates;
  const me = () => st.user.memberId, myName = () => (st.db.members.find((m) => m.id === me()) || {}).name || st.user.name;
  const help = () => S.reports.OFFICERS.filter((o) => ["Treasurer", "Secretary"].includes(o[1]));

  const TYPE = { Savings: ["Savings deposit", "up", "avail"], Withdraw: ["Withdrawal", "down", "loan"], Profit: ["Profit share", "gift", "profit"], "Loan Disbursement": ["Loan paid out", "loan", "loan"], "Loan Repayment": ["Loan repayment", "loan", "interest"], Subscription: ["Annual subscription", "receipt", ""], "Share-Out": ["December share-out", "gift", "commit"], "Bank Charge": ["Bank charge", "down", "loan"], Penalty: ["Penalty", "alert", "loan"] };
  const typeInfo = (t) => TYPE[t] || [t, "book", ""];
  const LOAN_STATUS = { Pending: ["Under review", "warn"], AwaitingApproval: ["Awaiting Chairperson approval", "warn"], Approved: ["Approved — awaiting payout", "ok"], Active: ["Active", "ok"], Cleared: ["Fully repaid", "mute"], Declined: ["Declined", "bad"] };
  const myLoans = () => (st.db.loans || []).filter((l) => l.memberId === me() && !l.voided).sort((a, b) => ((a.applicationDate || a.date || "") < (b.applicationDate || b.date || "") ? 1 : -1));
  /* the statement period the member chose: the list, the opening/closing balances and the PDF all use it */
  const MP_KEYS = ["all", "year", "lastYear", "lastMonth", "custom"], MP = () => D.presetOptions(today(), S.fy.table(st.db)).filter((x) => MP_KEYS.includes(x[0]));
  const stmtPeriod = () => { const p = st.stmtPeriod; if (!p || p.key === "all") return D.presetPeriod("all", today()); return p.key === "custom" ? p : D.presetPeriod(p.key, today(), S.fy.table(st.db)); };
  const history = () => { const p = stmtPeriod(); return L.memberLifetimeHistory(st.db, me(), { from: p.from, to: p.to, fy: p.fy, fyOpened: p.fyOpened, fyClosed: p.fyClosed }).slice().reverse(); };
  /* a member with no loan and no guarantee never sees anything about loans */
  const hasLoanLife = () => myLoans().length > 0 || (st.db.guarantees || []).some((g) => g.guarantorId === me() && ["Requested", "Active"].includes(g.status));
  const showHeld = (pos) => pos.committed > 0 || hasLoanLife();
  const hiddenTab = (k) => (k === "myloans" || k === "myguar") && !hasLoanLife();
  const first = () => String(myName() || "").split(/\s+/)[0];
  const viewOnly = () => !!st.user.readOnly;

  /* ---------- shared pieces ---------- */
  function txnRow(t, onOpen) {
    const [label, icon, tone] = typeInfo(t.type), eff = L.classifyTransaction(t).savings;
    return Row({ icon, tone, title: label, sub: fdate(t.date) + (t.purpose && t.purpose !== t.type ? " · " + t.purpose : ""),
      right: eff ? (eff > 0 ? "+" : "−") + num(Math.abs(eff)) : num(t.amount), rtone: eff > 0 ? "pos" : eff < 0 ? "neg" : "", rightSub: eff ? "Balance " + num(t.runningSavings) : "Not part of savings", onOpen: () => onOpen(t) });
  }
  function txnDetail(t) {
    const [label] = typeInfo(t.type), eff = L.classifyTransaction(t).savings;
    Modal(label, h("div", null, Field("Date", fdate(t.date)), Field("Amount", ugx(t.amount)), t.purpose && t.purpose !== t.type ? Field("Details", t.purpose) : null, t.receipt ? Field("Receipt", t.receipt) : null,
      Field("Effect on your savings", eff ? (eff > 0 ? "+ " : "− ") + ugx(Math.abs(eff)) : "None"), t.runningSavings != null ? Field("Savings after this", ugx(t.runningSavings)) : null,
      t.createdAt ? Field("Recorded", fdate(String(t.createdAt).slice(0, 10))) : null,
      t.approvalStatus && t.approvalStatus !== "Approved" ? h("p", { class: "mute" }, "Status: " + t.approvalStatus) : null,
      h("p", { class: "mute" }, "Something not right? Please contact " + help().map((o) => o[0] + " " + o[2]).join(" or ") + ".")));
  }
  const grouped = (rows) => { const out = []; let cur = ""; rows.forEach((t) => { const m = t.date.slice(0, 7); if (m !== cur) { cur = m; out.push(h("div", { class: "month" }, fdate(m + "-01").replace(/^1 /, ""))); } out.push(txnRow(t, txnDetail)); }); return out; };
  const waShare = (text) => { const a = document.createElement("a"); a.href = "https://wa.me/?text=" + encodeURIComponent(text); a.target = "_blank"; a.rel = "noopener"; a.style.display = "none"; document.body.append(a); a.click(); a.remove(); };
  function statementText() {
    const p = L.memberPosition(st.db, me()), last = history().slice(0, 5);
    return ["*Sons of Bethel (SOB) Savings Group*", "Statement for " + myName() + " (" + me() + ")", "As at " + fdate(today()), "", "Total savings: " + ugx(p.savings), "Held for guarantees: " + ugx(p.committed), "Available: " + ugx(p.available), "", "Latest activity:"]
      .concat(last.map((t) => "• " + fdate(t.date) + " " + typeInfo(t.type)[0] + " " + num(t.amount))).concat(["", "Issued from the SOB platform."]).join("\n");
  }
  const statementButtons = () => h("div", { class: "row" }, h("button", { class: "primary", id: "open-statement", onclick: () => openStatement(me(), false) }, Icon("book", 18), " View full statement"));
  const loanSummary = (loan) => { const v = LN.loanView(st.db, loan, today()), w = L.loanInterestPosition(loan, st.db, today()); return { v, w, paid: pct(w.principalPaid, v.principal) }; };
  const signInfo = () => (viewOnly() ? Banner("info", "You signed in with your name: you can view balances and statements. Sign in with your password to request a loan or change your password.", { label: "Sign in with PIN", onclick: async () => { await st.store.logout(); st.user = null; st.view = null; render(); } }) : null);

  /* a warm word, once each time the app is opened */
  function cheer(pos, paidSub) {
    if (st.cheered) return; st.cheered = true;
    const n = first(), hr = new Date().getHours(), hello = hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
    const msgs = pos.savings >= 1000000 ? [hello + ", " + n + ". Over a million saved: well done, keep going!"] : pos.savings > 0 ? [hello + ", " + n + ". Every shilling you save builds your future.", "Welcome, " + n + ". Your savings are growing, keep it up!", hello + ", " + n + ". Small steps, steady savings. You are doing well."] : [hello + ", " + n + ". Today is a good day to start saving."];
    if (paidSub) msgs.push("Thank you, " + n + ", for paying your subscription this year.");
    setTimeout(() => toast(msgs[Math.floor(Math.random() * msgs.length)]), 700);
  }
  /* ---------- HOME ---------- */
  function home() {
    const id = me(), pos = L.memberPosition(st.db, id), loans = myLoans(), active = loans.find((l) => l.status === "Active"), pend = loans.find((l) => ["Pending", "AwaitingApproval", "Approved"].includes(l.status));
    const reqs = (st.db.guarantees || []).filter((g) => g.guarantorId === id && g.status === "Requested");
    const year = today().slice(0, 4), paidSub = (st.db.transactions || []).some((t) => t.memberId === id && t.type === "Subscription" && !t.voided && (Number(t.forYear) === Number(year) || (!t.forYear && t.date.slice(0, 4) === year)));
    const el = h("div", null, signInfo());
    if (reqs.length) el.append(Banner("warn", reqs.length === 1 ? "Someone has asked you to guarantee a loan." : reqs.length + " people have asked you to guarantee a loan.", { label: "Review", onclick: () => go("myguar") }));
    if (!paidSub) el.append(Banner("info", "Your " + year + " annual subscription is not recorded yet. Please see the Treasurer.", { label: "Details", onclick: () => go("mysubs") }));
    if (grow) grow("top").forEach((n) => el.append(n));
    cheer(pos, paidSub);
    el.append(Hero({ hook: "My Savings", label: "Hello " + first() + " — your total savings", value: ugx(pos.savings), sub: "Your lifetime savings with SOB", children: h("div", null, StackBar([{ label: "Available to you", value: pos.available, cls: "c-avail" }].concat(showHeld(pos) ? [{ label: "Held for loans you guarantee", value: pos.committed, cls: "c-commit" }] : [])),
      h("div", { class: "mini-grid" }, h("div", { class: "mini" }, h("div", { class: "ml" }, "You can withdraw"), h("div", { class: "mv t-avail" }, ugx(pos.withdrawable))), showHeld(pos) ? h("div", { class: "mini" }, h("div", { class: "ml" }, "Held for guarantees"), h("div", { class: "mv t-commit" }, ugx(pos.committed))) : null)) }));
    /* My loan */
    if (active) {
      const { v, w, paid } = loanSummary(active);
      el.append(Section("My loan"), h("div", { class: "card click", "data-card": "My Loan Balance", role: "button", tabindex: 0, onclick: () => go("myloans") }, h("div", { class: "lbl" }, "You owe"), h("div", { class: "val t-loan" }, ugx(v.balance)),
        Progress(paid, "c-avail", "Principal repaid"), h("div", { class: "sub" }, paid + "% of the loan repaid · principal left " + ugx(w.principalOutstanding)),
        h("div", { class: "mini-grid" }, h("div", { class: "mini" }, h("div", { class: "ml" }, "Interest due now"), h("div", { class: "mv t-interest" }, ugx(w.unpaidInterest))), h("div", { class: "mini" }, h("div", { class: "ml" }, "Monthly interest"), h("div", { class: "mv" }, ugx(v.assignedMonthlyInterest))))));
    } else if (pend) {
      const [lbl, kind] = LOAN_STATUS[pend.status];
      el.append(Section("My loan"), h("div", { class: "card click", "data-card": "My Loan Balance", role: "button", tabindex: 0, onclick: () => go("myloans") }, h("div", { class: "lbl" }, "Loan application · " + ugx(pend.loanAmount)), h("div", { style: "margin-top:8px" }, badge(lbl, kind)), h("div", { class: "sub" }, "Tap to follow its progress")));
    }
    /* Guarantees summary */
    const given = (st.db.guarantees || []).filter((g) => g.guarantorId === id && g.status === "Active");
    if (given.length) el.append(Section("Loans I guarantee"), List([Row({ icon: "shield", tone: "commit", title: given.length + (given.length === 1 ? " active guarantee" : " active guarantees"), sub: "Held until the borrowers repay", right: ugx(pos.committed), onOpen: () => go("myguar") })]));
    if (grow) grow().forEach((n) => el.append(n));
    /* Shortcuts */
    el.append(Section("Quick actions"), h("div", { class: "grid" }, quick("book", "My statement", "See every transaction", () => openStatement(me(), false)), quick("phone", "Airtime", "Request airtime", () => go("airtime")), quick("gift", "Share-out & profit", "What December pays", () => go("myshare"))));
    /* Recent activity */
    const recent = history().slice(0, 5);
    el.append(Section("Recent activity", h("button", { class: "iconbtn", "aria-label": "See all", onclick: () => go("savings") }, Icon("chevron"))), recent.length ? List(recent.map((t) => txnRow(t, txnDetail))) : Empty({ icon: "wallet", title: "No activity yet", text: "Your savings and payments will appear here as they are recorded." }));
    el.append(h("p", { class: "mute", style: "font-size:13px;margin-top:20px" }, "Need help? " + help().map((o) => o[0] + " " + o[2]).join(" · ")));
    return el;
  }
  const quick = (icon, title, sub, fn) => h("div", { class: "card click", role: "button", tabindex: 0, onclick: fn, onkeydown: (e) => { if (e.key === "Enter") fn(); } }, h("div", { class: "lic", style: "margin-bottom:8px" }, Icon(icon)), h("div", { style: "font-weight:700" }, title), h("div", { class: "sub" }, sub));

  /* ---------- SAVINGS ---------- */
  function periodControl() {
    const p = stmtPeriod(), custom = st.stmtPeriod && st.stmtPeriod.key === "custom" || st.stmtCustom, from = h("input", { type: "date", id: "sp-from", value: p.from || "", max: today(), "aria-label": "From date" }), to = h("input", { type: "date", id: "sp-to", value: p.to, max: today(), "aria-label": "To date" });
    /* a financial-year period is independent: it opens with the recorded Balance Brought Forward only (never an inherited balance) */
    const fyRow = p.fy ? (S.fy.position(st.db, p.fy).rows.find((x) => x.memberId === me()) || { opening: 0, closing: 0 }) : null;
    const opening = fyRow ? fyRow.opening : (p.from ? L.memberSavingsAsOf(st.db, me(), D.addDays(p.from, -1)) : 0), closing = fyRow ? fyRow.closing : L.memberSavingsAsOf(st.db, me(), p.to);
    return h("div", { id: "stmt-period" }, Chips(MP(), custom ? "custom" : (st.stmtPeriod ? st.stmtPeriod.key : "all"), (k) => { if (k === "custom") { st.stmtCustom = true; render(); } else { st.stmtCustom = false; st.stmtPeriod = k === "all" ? null : D.presetPeriod(k, today(), S.fy.table(st.db)); render(); } }),
      custom ? h("div", { class: "pb-custom" }, h("label", null, "From", from), h("label", null, "To", to), h("button", { class: "primary", id: "sp-apply", onclick: () => { try { st.stmtPeriod = D.customPeriod(from.value, to.value, today()); st.stmtCustom = false; render(); } catch (e) { toast(e.message, true); } } }, "Show")) : null,
      h("div", { class: "mute", style: "font-size:13px;margin:0 0 8px", id: "stmt-note" }, p.from ? D.longDate(p.from) + " – " + D.longDate(p.to) + (fyRow ? " · Balance Brought Forward " : " · balance at start ") + ugx(opening) + " · closing " + ugx(closing) : "Everything up to " + D.longDate(p.to) + " · closing balance " + ugx(closing)));
  }
  function savings() {
    const pos = L.memberPosition(st.db, me()), all = history();
    const f = st.savFilter || "all", sets = { all: () => true, dep: (t) => t.type === "Savings", wd: (t) => ["Withdraw", "Share-Out", "Bank Charge"].includes(t.type), loan: (t) => ["Loan Repayment", "Loan Disbursement"].includes(t.type), sub: (t) => t.type === "Subscription", profit: (t) => t.type === "Profit" };
    const rows = all.filter(sets[f] || sets.all), box = h("div", { id: "stmt-list" });
    const paint = () => { box.replaceChildren(rows.length ? List(grouped(rows)) : Empty({ icon: "book", title: "Nothing here yet", text: f === "all" ? "Your transactions will appear as they are recorded." : "No transactions of this kind." })); };
    paint();
    return h("div", null, signInfo(), Hero({ hook: "My Savings", label: "Total savings", value: ugx(pos.savings), sub: "Lifetime balance — never reset at share-out", children: StackBar([{ label: "Available", value: pos.available, cls: "c-avail" }].concat(showHeld(pos) ? [{ label: "Held for guarantees", value: pos.committed, cls: "c-commit" }] : [])) }), statementButtons(),
      Section("Statement"), periodControl(), Chips([["all", "All"], ["dep", "Savings"], ["wd", "Withdrawals"]].concat(hasLoanLife() ? [["loan", "Loan"]] : []).concat([["sub", "Subscription"], ["profit", "Profit"]]), f, (k) => { st.savFilter = k; render(); }), box);
  }

  /* ---------- LOANS ---------- */
  /* four tap-to-choose amounts (a quarter, half, three quarters and all of the most the member can normally borrow), rounded to the nearest 50,000 (10,000 for small amounts) */
  const amountChoices = (max) => { const seen = {}, out = []; [0.25, 0.5, 0.75, 1].forEach((x) => { const step = max >= 200000 ? 50000 : 10000, v = Math.max(step, Math.round(max * x / step) * step); if (max >= 10000 && v <= max && !seen[v]) { seen[v] = 1; out.push({ value: v, label: num(v) }); } }); return out; };
  function applyForm() {
    const p = L.memberPosition(st.db, me()), el = L.loanEligibility(st.db, me());
    Form("Apply for a loan", [{ type: "note", text: "Your savings are " + ugx(p.savings) + ". You can normally borrow up to " + ugx(el.maxLoan) + " (3 × your savings). For more, guarantors can back the difference; the Admin will arrange it." }, { name: "amt", label: "How much do you need? (UGX) — tap one", type: "chips", choices: amountChoices(el.maxLoan), other: "Another amount", otherType: "number", inputmode: "numeric", otherPlaceholder: "Amount in UGX" }, { name: "purpose", label: "What is the loan for?", options: st.db.loanPurposes || S.gov.listOptions(st.db, "loan.Purpose"), other: true }],
      act(async (f) => { if (!(Number(f.amt) > 0)) throw new Error("Enter the amount you need"); await commit("applyForLoan", { memberId: me(), amount: Number(f.amt), purpose: f.purpose }); }, "Application sent. We will update you here."), "Send application");
  }
  /* the only place a member with no loan can find loans: a quiet row in More, with the rules before the form */
  function loanInfo() {
    const p = L.memberPosition(st.db, me()), el = L.loanEligibility(st.db, me());
    const m = Modal("Need a loan?", h("div", null, h("p", null, "Your savings: " + ugx(p.savings)), h("p", null, "You can normally borrow up to " + ugx(el.maxLoan) + " (" + el.multiple + " × your savings)."),
      h("p", { class: "mute" }, "For more than that, other members can guarantee the difference. Every application is checked by the Admin and approved by the Chairperson. You will see each step here once you apply."),
      viewOnly() ? h("p", { class: "mute" }, "Sign in with your password to apply.") : h("div", { class: "row" }, h("button", { class: "primary", id: "start-apply", onclick: () => { m.close(); applyForm(); } }, "Apply for a loan"))));
  }
  function loans() {
    const list = myLoans(), el = h("div", null, signInfo());
    el.append(viewOnly() ? null : h("div", { class: "row" }, h("button", { class: "primary", id: "apply", onclick: applyForm }, Icon("plus", 18), " Apply for a loan")));
    if (!list.length) { el.append(Empty({ icon: "loan", title: "No loans yet", text: "When you apply for a loan, you can follow every step here — approval, payout, repayments and interest." })); return el; }
    list.forEach((l) => {
      const [lbl, kind] = LOAN_STATUS[l.status] || [l.status, "mute"], live = ["Active", "Cleared"].includes(l.status), s = live ? loanSummary(l) : null;
      el.append(h("div", { class: "card click", style: "margin-bottom:12px", "data-loan": l.id, role: "button", tabindex: 0, onclick: () => loanDetail(l.id), onkeydown: (e) => { if (e.key === "Enter") loanDetail(l.id); } },
        h("div", { class: "row", style: "justify-content:space-between;align-items:center;margin:0" }, h("div", { class: "lbl" }, ugx(l.loanAmount) + " loan"), badge(lbl, kind)),
        live ? h("div", null, h("div", { class: "val t-loan" }, ugx(s.v.balance)), h("div", { class: "sub" }, l.status === "Cleared" ? "Fully repaid" : "You owe"), Progress(s.paid, "c-avail", "Principal repaid"), h("div", { class: "sub" }, s.paid + "% of the loan repaid")) : h("div", { class: "sub", style: "margin-top:8px" }, nextStep(l))));
    });
    el.append(null);
    return el;
  }
  const nextStep = (l) => ({ Pending: "The Admin is reviewing your application and any guarantors.", AwaitingApproval: "Reviewed. Waiting for the Chairperson's approval.", Approved: "Approved. The payout will be recorded by the Admin.", Declined: "This application was declined." + (l.declineReason ? " Reason: " + l.declineReason : "") }[l.status] || "");
  function loanDetail(id) {
    const loan = st.db.loans.find((l) => l.id === id), [lbl, kind] = LOAN_STATUS[loan.status] || [loan.status, "mute"], live = ["Active", "Cleared"].includes(loan.status), gs = (st.db.guarantees || []).filter((g) => g.loanId === id && g.status !== "Declined");
    const b = h("div", null, h("div", { class: "row", style: "margin:0 0 8px" }, badge(lbl, kind)));
    if (live) {
      const { v, w, paid } = loanSummary(loan);
      b.append(h("div", { class: "card" }, h("div", { class: "lbl" }, loan.status === "Cleared" ? "Fully repaid" : "You owe today"), h("div", { class: "val t-loan" }, ugx(v.balance)), Progress(paid, "c-avail", "Principal repaid"),
        Field("Loan amount", ugx(v.principal)), Field("Principal paid", ugx(w.principalPaid)), Field("Principal left", ugx(w.principalOutstanding)), Field("Interest charged so far", ugx(w.accruedInterest)), Field("Interest paid", ugx(w.interestPaid)), Field("Interest due now", ugx(w.unpaidInterest)), Field("Monthly interest", ugx(v.assignedMonthlyInterest)), Field("Paid out on", fdate(loan.date))));
      const steps = w.steps.slice().reverse();
      b.append(Section("Repayments"), steps.length ? List(steps.map((x) => Row({ icon: "loan", tone: "interest", title: ugx(x.amount), sub: fdate(x.date) + " · " + (x.interest ? ugx(x.interest) + " interest" : "no interest") + (x.principal ? " · " + ugx(x.principal) + " off the loan" : ""), right: x.principal ? "−" + num(x.principal) : "", rightSub: x.principal ? "off the loan" : "" }))) : Empty({ icon: "loan", title: "No repayments yet", text: "Repayments you make will show here, split into interest and loan." }));
    } else b.append(h("div", { class: "card" }, Field("Amount requested", ugx(loan.loanAmount)), Field("Applied on", fdate(loan.applicationDate)), h("p", { class: "mute" }, nextStep(loan))));
    if (gs.length) b.append(Section("Guarantors"), List(gs.map((g) => Row({ icon: "shield", tone: g.status === "Active" ? "commit" : "", title: (st.db.members.find((m) => m.id === g.guarantorId) || {}).name || g.guarantorId, sub: g.status === "Requested" ? "Asked — waiting for their answer" : g.status === "Active" ? "Backing " + ugx(L.guaranteeRemaining(g)) + " now" : "Released", right: ugx(g.amount), rightSub: g.releasedAmount ? "released " + num(g.releasedAmount) : "" }))));
    Modal("Loan " + ugx(loan.loanAmount), b);
  }

  /* ---------- GUARANTEES ---------- */
  function guarantees() {
    const id = me(), all = (st.db.guarantees || []), reqs = all.filter((g) => g.guarantorId === id && g.status === "Requested"), given = all.filter((g) => g.guarantorId === id && !["Requested", "Declined"].includes(g.status)), pos = L.memberPosition(st.db, id);
    const loanOf = (g) => (st.db.loans || []).find((l) => l.id === g.loanId) || {}, who = (m) => (st.db.members.find((x) => x.id === m) || {}).name || m;
    const el = h("div", null, signInfo());
    if (reqs.length) {
      el.append(h("div", { id: "guarantee-requests" }, Section("Waiting for your answer"), h("p", { class: "mute" }, "If you accept, the amount is held from your savings until the loan is repaid.")));
      reqs.forEach((g) => el.lastChild.append(h("div", { class: "card", style: "margin-bottom:12px" }, h("div", { class: "lbl" }, who(loanOf(g).memberId) + " asks you to guarantee"), h("div", { class: "val t-commit" }, ugx(g.amount)), h("div", { class: "sub" }, "On a loan of " + ugx(loanOf(g).loanAmount || 0) + " · you have " + ugx(pos.available) + " available"),
        viewOnly() ? h("p", { class: "mute" }, "Sign in with your password to answer.") : h("div", { class: "row" }, h("button", { class: "primary", "data-accept-guarantee": g.id, onclick: () => Confirm("Accept this guarantee?", ugx(g.amount) + " of your savings will be set aside until the loan is repaid.", "Yes, accept", act(async () => commit("acceptGuarantee", { id: g.id, evidence: "Accepted by the guarantor in the member portal" }), "Accepted — " + ugx(g.amount) + " is now set aside")) }, "Accept"),
          h("button", { class: "danger", "data-decline-guarantee": g.id, onclick: () => Form("Decline guarantee", [{ name: "reason", label: "Reason (optional)" }], act(async (f) => commit("declineGuarantee", { id: g.id, reason: f.reason }), "Declined"), "Decline") }, "Decline")))));
    }
    el.append(Hero({ label: "Held for loans you guarantee", value: ugx(pos.committed), sub: "Part of your savings, set aside until borrowers repay", cls: "", children: StackBar([{ label: "Available", value: pos.available, cls: "c-avail" }, { label: "Held", value: pos.committed, cls: "c-commit" }]) }));
    el.append(Section("Guarantees I have given"));
    el.append(given.length ? List(given.map((g) => Row({ icon: "shield", tone: g.status === "Active" ? "commit" : "", title: who(loanOf(g).memberId), sub: (g.status === "Active" ? "Still held " + ugx(L.guaranteeRemaining(g)) : "Fully released") + (g.releasedAmount ? " · released so far " + num(g.releasedAmount) : ""), right: ugx(g.amount), rightSub: "guaranteed", onOpen: () => Modal("Guarantee for " + who(loanOf(g).memberId), h("div", null, Field("You guaranteed", ugx(g.amount)), Field("Released back to you", ugx(g.releasedAmount || 0)), Field("Still held", ugx(g.status === "Active" ? L.guaranteeRemaining(g) : 0)), Field("Status", g.status), g.dateCommitted ? Field("Accepted on", fdate(g.dateCommitted)) : null, h("p", { class: "mute" }, "Your money is released as the borrower repays the loan itself — interest payments do not release it.")))}))) : Empty({ icon: "shield", title: "No guarantees", text: "When a member asks you to guarantee a loan, it will appear here for you to accept or decline." }));
    return el;
  }

  /* Add or change the email on record: a 6-digit code goes to the NEW address and only that code makes it the email on record. */
  function changeEmail() {
    Form("Email on record", [{ name: "email", label: "Your email address", type: "email" }], act(async (f) => {
      await st.store.call({ action: "emailStart", email: String(f.email || "").trim() });
      Form("Enter the code we emailed", [{ name: "code", label: "6-digit code", inputmode: "numeric" }], act(async (g) => { await st.store.call({ action: "emailVerify", code: String(g.code || "").trim() }); await st.store.load(); st.db = st.store.db; }, "Email saved"), "Confirm");
    }, "Code sent. Check your inbox."), "Send code");
  }
  /* ---------- MORE / SUBSCRIPTIONS / SHARE-OUT ---------- */
  function more() {
    const m = st.db.members.find((x) => x.id === me()) || {}, off = !!m.notifyOptOut;
    return h("div", null, signInfo(), List([
      Row({ icon: "receipt", title: "Annual subscription", sub: ugx(S.cycle.SUBSCRIPTION_AMOUNT) + " a year", onOpen: () => go("mysubs") }), Row({ icon: "gift", tone: "profit", title: "Share-out & profit", sub: "What December pays you", onOpen: () => go("myshare") }), Row({ icon: "phone", title: "Airtime", sub: "Request airtime from your savings", onOpen: () => go("airtime") }),
      hasLoanLife() ? null : Row({ icon: "loan", title: "Need a loan?", sub: "See if you qualify", onOpen: loanInfo }),
      viewOnly() ? null : Row({ icon: "bell", title: "SMS / WhatsApp notices", sub: off ? "Off — tap to switch on" : "On — tap to switch off", onOpen: act(async () => commit("setNotifyOptOut", { memberId: me(), optOut: !off }), off ? "Notices switched on" : "Notices switched off") }),
      viewOnly() || !st.live ? null : Row({ icon: "mail", title: "Email on record", sub: m.email ? m.email + " · tap to change" : "None yet · tap to add (used to recover your password)", onOpen: changeEmail }),
      viewOnly() || !st.live ? null : Row({ icon: "key", title: "Change my password", sub: "Keep it private", onOpen: () => document.getElementById("my-pin").click() })].filter(Boolean)),
      Section("Need help?"), List(help().map((o) => h("a", { class: "li click", href: "tel:" + o[2].replace(/\s/g, ""), style: "text-decoration:none;color:inherit" }, h("div", { class: "lic" }, Icon("phone")), h("div", { class: "lm" }, h("div", { class: "lt" }, o[0]), h("div", { class: "ls" }, o[1])), h("div", { class: "lr" }, h("b", null, o[2]))))));
  }
  function subs() {
    const year = today().slice(0, 4), mine = (st.db.transactions || []).filter((t) => t.memberId === me() && t.type === "Subscription" && !t.voided).sort((a, b) => (a.date < b.date ? 1 : -1));
    const paid = mine.some((t) => Number(t.forYear) === Number(year) || (!t.forYear && t.date.slice(0, 4) === year));
    return h("div", null, h("div", { class: "card" }, h("div", { class: "lbl" }, "Annual subscription " + year), h("div", { class: "val " + (paid ? "t-avail" : "t-commit") }, paid ? "Paid" : "Not yet paid"), h("div", { class: "sub" }, "" + ugx(S.cycle.SUBSCRIPTION_AMOUNT) + " a year. It is group income and is kept separate from your savings.")),
      paid ? null : Banner("info", "Please pay your subscription to the Treasurer: " + help()[0].join(" · ")), Section("Payment history"),
      mine.length ? List(mine.map((t) => Row({ icon: "receipt", title: "Subscription " + (t.forYear || t.date.slice(0, 4)), sub: "Paid " + fdate(t.date), right: ugx(t.amount) }))) : Empty({ icon: "receipt", title: "No subscription payments yet", text: "Your payments will show here once recorded." }));
  }
  function share() {
    const pos = L.memberPosition(st.db, me()), profits = history().filter((t) => t.type === "Profit"), outs = history().filter((t) => t.type === "Share-Out");
    return h("div", null, Hero({ label: "If the share-out were today", value: ugx(pos.available), sub: "This is what you would receive", children: h("div", null, StackBar([{ label: "You receive", value: pos.available, cls: "c-avail" }].concat(showHeld(pos) ? [{ label: "Stays held for guarantees", value: pos.committed, cls: "c-commit" }] : [])), h("div", { class: "mini-grid" }, h("div", { class: "mini" }, h("div", { class: "ml" }, "Total savings"), h("div", { class: "mv" }, ugx(pos.savings))), showHeld(pos) ? h("div", { class: "mini" }, h("div", { class: "ml" }, "Held"), h("div", { class: "mv t-commit" }, ugx(pos.committed))) : null)) }),
      Banner("info", showHeld(pos) ? "Only your available savings are paid in December. Money held for guarantees stays until released." : "Your savings are paid out in December."),
      Section("Profit I received"), profits.length ? List(profits.map((t) => txnRow(t, txnDetail))) : Empty({ icon: "gift", title: "No profit shared yet", text: "Profit is shared according to each member's eligible savings, once approved by the Chairperson." }),
      outs.length ? [Section("Past share-outs"), List(outs.map((t) => txnRow(t, txnDetail)))] : null);
  }
  return { hiddenTab, home, savings, loans, guarantees, more, subs, share, applyForm };
};
