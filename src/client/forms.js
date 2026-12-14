/* SOB client/forms — blank OFFICIAL FORMS, ready to print (new member registration, loan application, guarantor's consent, withdrawal request,
   change of member details, cash receipt). Every form carries the SOB letterhead and officers' footer (reports.brandedPage), prints on A4, and can
   optionally be pre-filled with a member's name, SOB ID and phone. A form is wording and empty lines only: it records nothing and changes nothing. */
(function (root, factory) {
  const api = factory(typeof module === "object" && module.exports ? function () { return require("../core/reports.js"); } : function () { return (root.SOB || {}).reports; });
  if (typeof module === "object" && module.exports) module.exports = api; else { root.SOB = root.SOB || {}; root.SOB.forms = api; }
})(typeof self !== "undefined" ? self : this, function (reports) {
  const esc = (v) => String(v === undefined || v === null ? "" : v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const BLANK = "&nbsp;".repeat(64), BOX = "[&nbsp;&nbsp;&nbsp;]";
  /* one section: a heading band, then a label | write-in line for each field (tall rows leave room to write) */
  const sec = (title, rows, minh) => '<table class="d"><thead><tr><th colspan="2">' + esc(title) + "</th></tr></thead><tbody>" +
    rows.map((r) => { const lab = Array.isArray(r) ? r[0] : r, val = Array.isArray(r) ? r[1] : ""; return '<tr data-minh="' + (minh || 24) + '"><td>' + esc(lab) + "</td><td>" + (val ? esc(val) : BLANK) + "</td></tr>"; }).join("") + "</tbody></table>";
  const sign = (labels, minh) => '<table class="d"><thead><tr>' + labels.map((l) => "<th>" + esc(l) + "</th>").join("") + '</tr></thead><tbody><tr data-minh="' + (minh || 46) + '">' + labels.map(() => "<td>" + "&nbsp;".repeat(30) + "</td>").join("") + "</tr></tbody></table>";
  const para = (t) => '<p style="margin:6px 0">' + esc(t) + "</p>";
  const who = (m) => m ? [["Full name", m.name || ""], ["SOB ID", m.id || ""], ["Phone / WhatsApp", m.phone || ""]] : [["Full name", ""], ["SOB ID (if already a member)", ""], ["Phone / WhatsApp", ""]];
  const office = (title, rows) => sec(title + " (OFFICE USE ONLY)", rows);

  const FORMS = [
    { id: "registration", title: "New member registration form", note: "For a person joining the group. Signed by the applicant and an introducing member, then approved.", needsMember: false,
      body: () => sec("A. Personal details", [["Full name (as on National ID)"], ["Date of birth"], ["Gender"], ["National ID number"], ["Phone / WhatsApp number"], ["E-mail address (optional)"], ["Village / parish / district"], ["Occupation"]]) +
        sec("B. Next of kin", [["Full name"], ["Relationship"], ["Phone number"]]) +
        sec("C. Introduced by (a member of the group)", [["Member's name"], ["SOB ID"]]) +
        para("I wish to join Sons of Bethel (SOB) Savings Group. I have read the group's rules and agree to follow them. I declare that the information given above is true and complete.") +
        sign(["Applicant's signature", "Date", "Introducing member's signature"]) +
        office("Admission", [["Registration / subscription paid (UGX)"], ["Opening savings (UGX)"], ["Receipt number and date"], ["SOB ID issued"]]) +
        sign(["Received by (officer)", "Approved by (Chairperson)", "Date approved"], 40) },
    { id: "loan", title: "Loan application form", note: "To be filled in by the member asking for a loan, with the guarantors' details. Officers complete the last part.", needsMember: true,
      body: (m) => sec("A. Applicant", who(m)) +
        sec("B. The loan requested", [["Amount requested (UGX, in figures)"], ["Amount in words"], ["What the loan is for"], ["Proposed repayment date / period"], ["Other loans I currently owe (UGX)"]]) +
        sec("C. Guarantor 1", [["Full name"], ["SOB ID"], ["Phone"], ["Amount guaranteed (UGX)"]]) +
        sec("D. Guarantor 2", [["Full name"], ["SOB ID"], ["Phone"], ["Amount guaranteed (UGX)"]]) +
        para("I declare that the information I have given is true. I understand that I must repay this loan, with the interest and any penalties, by the date approved by the group, and that my savings and my guarantors' guaranteed savings may be used to settle any unpaid amount as the SOB rules allow.") +
        sign(["Applicant's signature", "Date", "Guarantors' signatures (both)"]) +
        office("Decision", [["My savings at the date of application (UGX)"], ["Savings available after guarantees (UGX)"], ["Recommended by (Treasurer)"], ["Decision (approved / declined / deferred) and reason"], ["Amount approved (UGX)"], ["Repayment deadline"], ["Loan ID"]]) +
        sign(["Treasurer's signature", "Chairperson's signature", "Date"], 40) },
    { id: "guarantor", title: "Guarantor's consent form", note: "Each guarantor signs one, so the guarantee is on paper before the loan is paid out.", needsMember: true, memberLabel: "Borrower",
      body: (m) => sec("A. The borrower", (m ? [["Borrower's name", m.name || ""], ["Borrower's SOB ID", m.id || ""]] : [["Borrower's name"], ["Borrower's SOB ID"]]).concat([["Loan amount requested (UGX)"], ["Loan ID (if issued)"]])) +
        sec("B. The guarantor", [["Guarantor's full name"], ["SOB ID"], ["Phone"], ["My savings today (UGX)"], ["Amount I guarantee (UGX)"]]) +
        para("I agree to guarantee the loan above up to the amount I have written. I understand that this part of my savings is held back and is not available to me until the loan is repaid, and that if the borrower does not repay, the group may recover the unpaid amount from it as the SOB rules allow. I have not been pressured to sign.") +
        sign(["Guarantor's signature", "Date", "Witnessed by (officer)"]) },
    { id: "withdrawal", title: "Savings withdrawal request", note: "A member asks to take out savings. Any bank or mobile money charge is recorded by the officer.", needsMember: true,
      body: (m) => sec("A. Member", who(m)) +
        sec("B. Request", [["Amount to withdraw (UGX, in figures)"], ["Amount in words"], ["Reason (optional)"], ["Paid by: cash  " + BOX + "   mobile money  " + BOX + "   bank  " + BOX], ["Mobile money / bank number"]]) +
        para("I ask the group to pay me the amount above from my own savings. I understand it reduces my savings and any charges are paid from it as the SOB rules allow.") +
        sign(["Member's signature", "Date", "Received the money (signature)"]) +
        office("Checks", [["Savings before (UGX)"], ["Savings available after guarantees (UGX)"], ["Charges, if any (UGX)"], ["Savings after (UGX)"], ["Entry number in the ledger"]]) +
        sign(["Treasurer's signature", "Chairperson's signature", "Date"], 40) },
    { id: "details", title: "Change of member details", note: "When a member changes phone number, address, e-mail or next of kin.", needsMember: true,
      body: (m) => sec("A. Member", who(m)) +
        sec("B. What changes (write the new details)", [["New phone / WhatsApp number"], ["New e-mail address"], ["New address"], ["New next of kin (name, relationship, phone)"], ["Anything else"], ["Reason for the change"]]) +
        para("I declare that the new details above are correct and that I ask the group to update my record.") +
        sign(["Member's signature", "Date", "Identity checked by (officer)"]) +
        office("Update", [["Updated in the system on (date)"], ["Updated by"]]) },
    { id: "receipt", title: "Cash received - receipt", note: "A receipt for any money paid in cash. Two copies on one page: cut and give one to the member.", needsMember: true,
      body: (m) => ["MEMBER COPY", "OFFICE COPY"].map((c) => sec(c + "  -  Receipt No. ..................   Date .................", who(m).slice(0, 2).concat([["Amount received (UGX, in figures)"], ["Amount in words"], ["Paid for: savings " + BOX + "  loan repayment " + BOX + "  subscription " + BOX + "  other " + BOX], ["Loan ID (for a loan repayment)"]]), 22) + sign(["Received by (officer's name and signature)", "Paid by (member's signature)"], 34)).join('<p style="margin:10px 0;border-top:1px dashed #999"></p>') }
  ];
  const catalogue = () => FORMS.map((f) => ({ id: f.id, title: f.title, note: f.note, needsMember: !!f.needsMember, memberLabel: f.memberLabel || "Member" }));
  function html(id, opts, meta) {
    const f = FORMS.find((x) => x.id === id); if (!f) throw new Error("NOT_FOUND: form " + id);
    const m = opts && opts.member ? opts.member : null, R = reports(); if (!R || !R.brandedPage) throw new Error("The report module is not loaded");
    return R.brandedPage(f.title, f.body(m), Object.assign({}, meta || {}, { period: "", generated: "" }));
  }
  return { catalogue, html, FORMS };
});
