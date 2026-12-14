/* Official forms: six forms, each on the SOB letterhead; a member's name, ID and phone fill in where a form needs them; nothing else is invented. */
const assert = require("assert"), F = require("../src/client/forms.js");
let n = 0; const t = (name, fn) => { fn(); n++; };
t("six forms are offered", () => assert.deepStrictEqual(F.catalogue().map((f) => f.id), ["registration", "loan", "guarantor", "withdrawal", "details", "receipt"]));
t("every form carries the letterhead and its own title, with no 'Reporting period' wording", () => { F.catalogue().forEach((f) => { const h = F.html(f.id, {}, {}); assert(/Sons of Bethel \(SOB\) Savings Group/.test(h) && h.includes(f.title), f.id); assert(!/Reporting period/.test(h), f.id + " has no reporting period"); }); });
t("a member is filled into the forms that need one, and into no other", () => { const m = { id: "SOB-007", name: "Erick Musoke", phone: "0775397527" };
  F.catalogue().forEach((f) => { const h = F.html(f.id, { member: m }, {}); assert.strictEqual(/Erick Musoke/.test(h), f.needsMember, f.id); }); assert(!/Erick/.test(F.html("loan", {}, {}))); });
t("the loan form has the applicant, two guarantors, the declaration and the office decision", () => { const h = F.html("loan", {}, {}); ["A. Applicant", "C. Guarantor 1", "D. Guarantor 2", "I declare that the information I have given is true", "Decision (OFFICE USE ONLY)", "Amount approved"].forEach((x) => assert(h.includes(x), x)); });
t("text is escaped", () => assert(!/<script/.test(F.html("withdrawal", { member: { id: "X", name: "<script>alert(1)</script>", phone: "" } }, {}))));
console.log(n + " forms tests passed");
