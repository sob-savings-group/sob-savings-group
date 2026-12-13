/* SOB core/yearend — the FINAL STATEMENT each member signs for at the share-out.
   slip(db, memberId, year)  one member's whole financial year: every entry, running savings balance, the subscription taken, the amount paid out, loans still owed,
                             and an acknowledgement-of-receipt block.
   render(db, year, o)       the printable A4 document: four statements to a page (a statement with too many lines gets its own page), and every statement printed twice,
                             once as the MEMBER COPY and once as the ADMINISTRATION COPY for the file. Nothing here posts or changes a record; every figure comes from the ledger. */
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const dep = (n, f) => (isNode ? require("./" + f) : root.SOB[n]);
  const api = factory(dep("dates", "dates.js"), dep("ledger", "ledger.js"), dep("fy", "fy.js"));
  if (isNode) module.exports = api; else { root.SOB = root.SOB || {}; root.SOB.yearend = api; }
})(typeof self !== "undefined" ? self : this, function (D, L, FY) {
  /* the official shield and eagle logo, as on every other report (looked up when printing, so load order never matters) */
  const brand = () => { try { return (typeof module === "object" && module.exports ? require("./reports.js") : (self.SOB || {}).reports) || {}; } catch (e) { return {}; } };
  const cycleMod = () => { try { return (typeof module === "object" && module.exports ? require("./cycle.js") : (self.SOB || {}).cycle) || null; } catch (e) { return null; } };
  /* the officers named on every statement header (the same numbers as the report footer) */
  const contacts = () => "Chairperson 0706 496 404  |  Treasurer 0755 924 822";
  const num = (n) => Math.round(Number(n) || 0).toLocaleString("en-US");
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const LABEL = { Savings: "Savings deposit", Withdraw: "Withdrawal", Profit: "Profit share", "Loan Disbursement": "Loan paid out", "Loan Repayment": "Loan repayment", Subscription: "Annual subscription", "Share-Out": "Share-out paid", "Bank Charge": "Bank charge", Penalty: "Penalty", Interest: "Loan interest", "Savings Offset": "Savings used for a loan", "Reserve Rounding": "Under UGX 1,000 to reserve" };
  const QUARTER_ROWS = 13;   // lines that fit in a quarter page; longer statements are printed on a page of their own
  const clip = (s, n) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };

  /* an OPEN year is shown as at today, or as at the planned share-out date when that is still ahead (so the envelope amounts, loan interest and the signed date are those of payout day) */
  const asOfOf = (cyc, asOf) => cyc.closedDate || (asOf && D.isISO(asOf) && asOf > D.todayISO() && D.yearOf(asOf) === cyc.year ? asOf : D.todayISO());
  function slip(db, memberId, year, pvRows, asOf) {
    const m = (db.members || []).find((x) => x.id === memberId); if (!m) throw new Error("UNKNOWN_MEMBER: " + memberId);
    const tb = FY.table(db), cyc = tb.find((c) => c.year === Number(year)); if (!cyc) throw new Error("NOT_FOUND: financial year " + year);
    const to = asOfOf(cyc, asOf), opening = FY.openingOf(db, cyc.year, memberId);
    const mine = L.activeTransactions(db).filter((t) => t.memberId === memberId && FY.yearOfEntry(db, t, tb) === cyc.year).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt || "") < (b.createdAt || "") ? -1 : 1));
    let bal = opening; const tot = { saved: 0, profit: 0, withdrawn: 0, subscription: 0, charges: 0, shareOut: 0, loansTaken: 0, loansRepaid: 0, rounding: 0 };
    const rows = mine.map((t) => {
      const c = L.classifyTransaction(t); bal += c.savings; const amt = Number(t.amount) || 0;
      if (t.type === "Savings") tot.saved += amt; else if (t.type === "Profit") tot.profit += amt; else if (t.type === "Withdraw") tot.withdrawn += amt; else if (t.type === "Subscription") tot.subscription += t.viaSavings || t.deductedAtShareOut ? amt : 0; else if (t.type === "Bank Charge") tot.charges += amt; else if (t.type === "Share-Out") tot.shareOut += amt;
      else if (t.type === "Reserve Rounding") tot.rounding += amt; else if (t.type === "Loan Disbursement") tot.loansTaken += amt; else if (t.type === "Loan Repayment") tot.loansRepaid += amt;
      const loan = t.type === "Loan Disbursement" ? amt : t.type === "Loan Repayment" ? -amt : null;
      const paidDirect = t.type === "Subscription" && !(t.viaSavings || t.deductedAtShareOut);
      return { date: D.toDisplay(t.date), details: (LABEL[t.type] || t.type) + (paidDirect ? " (paid in cash)" : "") + (t.purpose && !/^(Annual subscription|December share-out|Savings)/i.test(t.purpose) ? " - " + clip(t.purpose, 26) : ""), savings: c.savings || null, loan, balance: bal, id: t.id };
    });
    const loans = L.activeLoans(db).filter((l) => l.memberId === memberId && D.isISO(l.date) && l.date <= to).map((l) => ({ id: l.id, owed: Math.max(0, L.loanOutstanding(l, db, to)) })).filter((l) => l.owed > 0);
    const subPaid = L.activeTransactions(db).some((t) => t.type === "Subscription" && t.memberId === memberId && Number(t.forYear) === cyc.year);
    /* before the share-out is run there is nothing paid yet: show what WOULD be paid (clearly marked), so a preview never reads "0" */
    let projected = null; if (!(db.shareOutEvents || []).some((e) => e.year === cyc.year) && !tot.shareOut) { const CY = cycleMod(), r = pvRows ? pvRows.find((x) => x.memberId === memberId) : CY && CY.previewShareOut(db, cyc.year, to).rows.find((x) => x.memberId === memberId); if (r) projected = { payout: r.withdraw, subscription: r.subscriptionDeducted, subUnpaid: r.subscriptionUnpaid || 0, rounding: r.roundingToReserve, left: bal - r.subscriptionDeducted - r.withdraw - r.roundingToReserve }; }
    return { memberId, name: m.name, phone: m.phone || "", year: cyc.year, projected, from: cyc.openedDate, to, closed: !!cyc.closedDate, opening, rows, closing: bal, totals: tot, loans, subscriptionPaid: subPaid, subscriptionAmount: (((db.policy || []).find((p) => p.id === "subscription-policy") || {}).amount > 0 ? Number(((db.policy || []).find((p) => p.id === "subscription-policy") || {}).amount) : 5000), shareOutDate: projected && to > D.todayISO() ? to : ((db.shareOutEvents || []).find((e) => e.year === cyc.year) || {}).date || "", guarantees: (db.guarantees || []).filter((g) => g.guarantorId === memberId && L.liveGuarantee(g) && L.guaranteeRemaining(g) > 0).map((g) => ({ loanId: g.loanId, borrower: ((db.members || []).find((x) => x.id === ((db.loans || []).find((l) => l.id === g.loanId) || {}).memberId) || {}).name || "", amount: L.guaranteeRemaining(g) })), paidOut: tot.shareOut, ref: "YE-" + cyc.year + "-" + memberId.replace(/^SOB-/, "") };
  }
  /* every statement of a year. The share-out preview is worked out ONCE for everybody (not once per member), inside one ledger index, so 100+ members stay fast */
  const all = (db, year, ids, asOf) => L.indexed(db, () => { const set = ids && ids.length ? new Set(ids) : null, cyc = FY.table(db).find((c) => c.year === Number(year)), CY = cycleMod(); let pv = null;
    if (cyc && CY && !(db.shareOutEvents || []).some((e) => e.year === cyc.year)) { try { pv = CY.previewShareOut(db, cyc.year, asOfOf(cyc, asOf)).rows; } catch (e) { pv = null; } }
    return (db.members || []).filter((m) => m.status !== "Inactive" && (!set || set.has(m.id))).map((m) => slip(db, m.id, year, pv || undefined, asOf)).filter((s) => s.rows.length || s.opening || s.closing); });

  /* ---------- the printed page ---------- */
  /* the words of a statement, as plain data: the printed page and the downloaded PDF are both made from these, so they always say the same thing */
  function summaryLines(s) {
    const t = s.totals, out = [["Brought forward", num(s.opening)], ["Saved in the year", num(t.saved)]];
    if (t.profit) out.push(["Profit share", num(t.profit)]); if (t.withdrawn) out.push(["Withdrawals", "-" + num(t.withdrawn)]); if (t.charges) out.push(["Bank charges", "-" + num(t.charges)]); if (t.subscription) out.push(["Subscription deducted", "-" + num(t.subscription)]);
    if (s.projected) { if (s.projected.subscription) out.push(["Subscription to be deducted", "-" + num(s.projected.subscription)]); out.push(["To be paid at share-out", num(s.projected.payout), true]); if (s.projected.rounding) out.push(["Under UGX 1,000, to reserve", "-" + num(s.projected.rounding)]); out.push(["Stays in the account", num(s.projected.left)]); }
    else { out.push(["Paid out at share-out", num(t.shareOut), true]); if (t.rounding) out.push(["Under UGX 1,000, to reserve", "-" + num(t.rounding)]); out.push(["Left in the account", num(s.closing)]); }
    return out;
  }
  /* what the member starts the next financial year with: its own coloured box on every statement (mandatory) */
  function nextOpening(s, copy) { return ["Opening savings FY" + s.year + "/" + (Number(s.year) + 1), copy === "admin" || copy === "final" ? "" : "UGX " + num(s.projected ? s.projected.left : s.closing)]; }   // the Administration copy leaves it EMPTY: the member writes their own figure when returning it
  function noteLines(s, copy) {
    const out = [];
    if (s.guarantees.length) out.push("Guarantor: UGX " + num(s.guarantees.reduce((a, g) => a + g.amount, 0)) + " of your savings stays in the account until repayments release it.");
    if (!s.subscriptionPaid && !(s.projected && s.projected.subscription > 0 && !s.projected.subUnpaid)) out.push("Subscription UGX " + num(s.subscriptionAmount) + " for " + s.year + " is not yet fully paid.");
    return out;
  }
  const owedText = (s) => s.loans.length ? " I declare that I still owe " + s.loans.map((l) => l.id + " UGX " + num(l.owed)).join("; ") + " and that this loan is true and payable." : "";
  const ackText = (s, copy) => copy === "final" ? "I confirm that I have received the cash of UGX " + num(s.projected ? s.projected.payout : s.paidOut) + " for my Financial Year " + s.year + " share-out" + (s.shareOutDate ? " of " + D.toDisplay(s.shareOutDate) : "") + ", and that my opening savings for FY" + s.year + "/" + (Number(s.year) + 1) + " are as I have written above." + owedText(s) : "I acknowledge that I have received UGX " + num(s.projected ? s.projected.payout : s.paidOut) + " as my share-out" + (s.shareOutDate ? " of " + D.toDisplay(s.shareOutDate) : "") + " for Financial Year " + s.year + ", and that the entries above are correct." + owedText(s);
  const RIB = { member: "MEMBER COPY", admin: "ADMINISTRATION COPY - RETURN", final: "FINAL COPY" }, cashOf = (s) => ["Cash received", "UGX " + num(s.projected ? s.projected.payout : s.paidOut)];
  const sigLabels = (copy) => ["Member signature", "Date", copy === "admin" ? "Paid by (officer)" : "Officer signature"];
  const refText = (s, showId) => (showId === false ? "Final statement " + s.year : s.ref) + (s.closed ? "" : " - year still open: not final");
  const money = (v) => (v == null ? "" : (v < 0 ? "-" : "") + num(Math.abs(v)));
  function slipHTML(s, copy, big, showId) {
    const rows = s.rows.map((r) => "<tr><td>" + esc(r.date) + "</td><td>" + esc(r.details) + '</td><td class="n' + (r.savings < 0 ? " neg" : "") + '">' + money(r.savings) + '</td><td class="n">' + money(r.loan) + '</td><td class="n">' + num(r.balance) + "</td></tr>").join("");
    const sum = summaryLines(s).map((l) => "<tr><td>" + (l[2] ? "<b>" + l[0] + "</b>" : l[0]) + '</td><td class="n">' + (l[2] ? "<b>" + l[1] + "</b>" : l[1]) + "</td></tr>").join("");
    const notes = noteLines(s, copy).map((x) => '<div class="note">' + esc(x) + "</div>").join(""), sl = sigLabels(copy);
    return '<section class="slip' + (big ? " big" : "") + (copy === "admin" ? " adm" : copy === "final" ? " fin" : "") + '"><div class="rib">' + RIB[copy] + '</div>' +
      '<div class="top"><div class="hd"><i class="lg sh"></i><i class="lg eg"></i><b>SONS OF BETHEL SAVINGS GROUP</b><span>Final statement - Financial Year ' + s.year + "</span></div>" + '<div class="ct">' + esc(contacts()) + "</div></div>" +
      '<div class="who"><b>' + esc(s.name) + "</b> &nbsp; " + (showId === false ? "" : esc(s.memberId)) + (s.phone ? " &nbsp; " + esc(s.phone) : "") + '<span class="per">' + esc(D.toDisplay(s.from)) + " to " + esc(D.toDisplay(s.to)) + "</span></div>" +
      '<table class="tx"><thead><tr><th>Date</th><th>Details</th><th class="n">Savings</th><th class="n">Loan</th><th class="n">Balance</th></tr></thead><tbody>' + (s.opening ? '<tr><td></td><td>Brought forward</td><td></td><td></td><td class="n">' + num(s.opening) + "</td></tr>" : "") + (rows || '<tr><td colspan="5">No entries in this year.</td></tr>') + "</tbody></table>" +
      '<table class="sm">' + sum + "</table>" + (copy === "final" ? '<div class="nxt"><span>Cash received</span><b class="fill"><i>UGX</i><u>' + esc(cashOf(s)[1].replace(/^UGX\s*/, "")) + "</u></b></div>" : "") + '<div class="nxt"><span>' + esc(nextOpening(s, copy)[0]) + "</span>" + '<b class="fill"><i>UGX</i><u>' + esc(String(nextOpening(s, copy)[1]).replace(/^UGX\s*/, "")) + "</u></b>" + "</div>" + notes +
      '<div class="ack">' + esc(ackText(s, copy)).replace(/UGX [\d,]+/, (m) => "<b>" + m + "</b>") + "</div>" +
      '<div class="sig"><div><i></i>' + sl[0] + "</div><div><i></i>" + sl[1] + "</div><div><i></i>" + sl[2] + "</div></div>" +
      '<div class="ref">' + esc(refText(s, showId)) + "</div></section>";
  }
  /* the same statements as plain data for the PDF file (no HTML): { title, perPage, slips: [ { copy, ribbon, ... } ] } in printing order */
  function pdfModel(db, year, o) {
    o = o || {}; const list = all(db, year, o.ids, o.date), copies = (o.copies && o.copies.length ? o.copies : ["member", "admin"]), per = Number(o.perPage) === 1 ? 1 : 4, slips = [];
    const one = (s, cp) => ({ copy: cp, ribbon: RIB[cp], heading: "Final statement - Financial Year " + s.year, contact: contacts(), name: s.name, idLine: [o.showId === false ? "" : s.memberId, s.phone].filter(Boolean).join("   "), period: D.toDisplay(s.from) + " to " + D.toDisplay(s.to),
      opening: s.opening ? num(s.opening) : "", rows: s.rows.map((r) => [r.date, r.details, money(r.savings), money(r.loan), num(r.balance)]), summary: summaryLines(s), next: nextOpening(s, cp), cash: cp === "final" ? cashOf(s) : null, notes: noteLines(s, cp), ack: ackText(s, cp), sig: sigLabels(cp), ref: refText(s, o.showId) });
    copies.forEach((cp) => list.forEach((s) => slips.push(one(s, cp))));
    return { title: "Final statements FY" + year, year: Number(year), perPage: per, count: list.length, slips };
  }
  const CSS = "@page{size:A4;margin:7mm}*{box-sizing:border-box}body{font:7.4pt/1.28 Arial,Helvetica,sans-serif;color:#111;margin:0}.pg{width:196mm;height:283mm;page-break-after:always;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:0}.pg.one{display:block}.pg:last-child{page-break-after:auto}" +
    ".nxt{display:flex;justify-content:space-between;align-items:center;gap:2mm;margin:1mm 0;padding:1.4mm 2mm;border:.45mm solid #5b2a86;border-radius:1.2mm;background:#ede4f7;color:#3b1a5a;font-weight:700;font-size:1.12em}.nxt b{font-size:1.1em}.nxt b.fill{display:flex;justify-content:space-between;align-items:center;flex:1;max-width:48%;border:.3mm solid #5b2a86;background:#fff;height:5.5mm;padding:0 1.2mm;font-size:.95em}.nxt b.fill i{font-style:normal;color:#5b2a86}.nxt b.fill u{text-decoration:none;color:#111}.slip>*{flex-shrink:0}.slip{border:.4mm dashed #999;padding:3mm 3.2mm;position:relative;overflow:hidden;display:flex;flex-direction:column;justify-content:space-between;gap:1.1mm}.slip.big{height:283mm;font-size:9.5pt;border:0;padding:6mm}" +
    ".slip.fin .rib{background:#1f6b4a}.rib{position:absolute;right:0;top:0;background:#5b2a86;color:#fff;font-size:6pt;letter-spacing:.4px;padding:.6mm 2mm;font-weight:700}.adm .rib{background:#7a1f44}" +
    ".hd{display:block;position:relative;min-height:9mm;padding-left:20mm;border-bottom:.35mm solid #5b2a86;padding-bottom:1mm;margin-right:24mm}.hd b,.hd span{display:block}.lg{position:absolute;top:0;width:9mm;height:9mm;background-repeat:no-repeat;background-position:center;background-size:contain;-webkit-print-color-adjust:exact;print-color-adjust:exact}.lg.sh{left:0}.lg.eg{left:10mm}.big .lg{width:14mm;height:14mm}.big .lg.eg{left:15mm}.big .hd{padding-left:31mm;min-height:14mm}" +
    (() => { const B = brand(); return (B.SHIELD ? ".lg.sh{background-image:url(" + B.SHIELD + ")}" : "") + (B.LOGO ? ".lg.eg{background-image:url(" + B.LOGO + ")}" : ""); })() +
    ".hd{}.hd b{font-size:8.4pt;color:#5b2a86}.ct{font-size:6pt;color:#5b2a86;font-weight:700;white-space:nowrap;margin-top:.6mm}.hd span{font-size:7pt}" +
    ".who{display:flex;flex-wrap:wrap;gap:0 3mm;align-items:baseline;font-size:8pt}.per{margin-left:auto;font-size:6.6pt;color:#444}" +
    "table{border-collapse:collapse;width:100%}.tx th{background:#f1e9f8;text-align:left;font-size:6.6pt;border-bottom:.2mm solid #999}.tx td,.tx th{padding:.2mm .8mm}.tx td{border-bottom:.1mm solid #ddd;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:34mm}.tx td:nth-child(2){max-width:38mm}.n{text-align:right}.neg{color:#a01f30}" +
    ".sm{width:62%;margin-left:auto;font-size:7pt}.sm td{padding:.1mm .8mm;border-bottom:.1mm solid #eee}.note{font-size:6.6pt;color:#7a1f44}.ack{font-size:7pt;border:.2mm solid #5b2a86;padding:1mm 1.6mm;margin-top:2mm}" +
    ".sig{display:flex;gap:3mm;margin-top:3.6mm}.sig div{flex:1;font-size:6.2pt;color:#444;text-align:center}.sig i{display:block;border-bottom:.25mm solid #111;height:5.5mm}.ref{font-size:5.6pt;color:#777;text-align:right}" +
    ".big .tx td{max-width:none}.big .hd b{font-size:12pt}.big .sig i{height:12mm}@media screen{body{background:#eee;padding:6mm}.pg{background:#fff;margin:0 auto 6mm;box-shadow:0 2px 10px rgba(0,0,0,.2)}.bar{position:sticky;top:0;z-index:50;background:#5b2a86;color:#fff;padding:8px 12px;margin:-6mm -6mm 6mm;display:flex;gap:10px;align-items:center}.bar button{padding:8px 14px;font-size:15px;border-radius:8px;border:0;background:#fff;color:#5b2a86;font-weight:700}}@media print{.bar{display:none}}";
  /* o: { ids: [memberIds] (default everyone), copies: ["member","admin"], perPage: 4 | 1, showId: false hides the SOB ID, toolbar } */
  function render(db, year, o) {
    o = o || {}; const list = all(db, year, o.ids, o.date), copies = (o.copies && o.copies.length ? o.copies : ["member", "admin"]), per = Number(o.perPage) === 1 ? 1 : 4;
    const small = per === 4 ? list.filter((s) => s.rows.length + (s.opening ? 1 : 0) <= QUARTER_ROWS) : [], large = per === 4 ? list.filter((s) => !small.includes(s)) : list, pages = [];
    copies.forEach((cp) => {
      for (let i = 0; i < small.length; i += 4) pages.push('<div class="pg">' + small.slice(i, i + 4).map((s) => slipHTML(s, cp, false, o.showId)).join("") + "</div>");
      large.forEach((s) => pages.push('<div class="pg one">' + slipHTML(s, cp, true, o.showId) + "</div>"));
    });
    const bar = o.toolbar ? '<div class="bar"><b>Final statements - Financial Year ' + year + ": " + list.length + " members, " + pages.length + ' pages' + (o.stamp ? " &middot; app version " + esc(o.stamp) : "") + '</b><button onclick="window.print()">Print / Save as PDF</button></div>' : "";
    return "<!doctype html><html><head><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\"><title>Final statements FY" + year + "</title><style>" + CSS + "</style></head><body>" + bar + (o.toolbar ? "<script>(function(){var b=document.body,fit=function(){var w=document.documentElement.clientWidth;b.style.zoom=w<790?(w/790):1};fit();addEventListener('resize',fit);onbeforeprint=function(){b.style.zoom=1};onafterprint=fit})()</script>" : "") + (pages.join("") || "<p>No members have entries in this financial year.</p>") + "</body></html>";
  }
  /* THE FINAL COPY: ONE sheet for the whole group. Every member, the cash received, a box for the member to write the opening savings of the new year, and a signature. */
  function registerHTML(db, year, o) {
    o = o || {}; const list = all(db, year, o.ids, o.date), B = brand(), nxt = "FY" + year + "/" + (Number(year) + 1), cash = (s) => Math.round(s.projected ? s.projected.payout : s.paidOut || 0), total = list.reduce((a, s) => a + cash(s), 0);
    const body = '<table class="d fc"><thead><tr><th>No.</th><th>SOB ID</th><th>Member</th><th class="n">Cash received (UGX)</th><th>Opening savings ' + nxt + ' (UGX): member writes</th><th>Member signature</th></tr></thead><tbody>' +
      list.map((s, i) => '<tr data-minh="26"><td>' + (i + 1) + "</td><td>" + esc(o.showId === false ? "" : s.memberId) + "</td><td>" + esc(s.name) + '</td><td class="n">' + num(cash(s)) + "</td><td></td><td></td></tr>").join("") +
      '<tr class="tot"><td></td><td></td><td>Total cash paid out</td><td class="n">' + num(total) + "</td><td></td><td></td></tr></tbody></table>" +
      '<p style="margin-top:6mm">Final copy, Financial Year ' + year + ". Each member confirms the cash received and writes the opening savings for " + nxt + ' in the box, then signs. Chairperson ' + esc(contacts().split("|")[0].replace("Chairperson", "").trim()) + " | " + esc(contacts().split("|")[1] ? contacts().split("|")[1].trim() : "") + "</p>";
    return B.brandedPage ? B.brandedPage("Final copy - cash received, FY" + year, body, Object.assign({ period: (o.date && o.date > D.todayISO() ? "Payout date " + D.toDisplay(o.date) : "As at " + D.toDisplay(D.todayISO())), generated: D.toDisplay(D.todayISO()) }, o.meta || {})) : body;
  }
  return { slip, all, render, pdfModel, registerHTML, QUARTER_ROWS, _ackText: ackText };
});
