/* A new member is welcomed by text on registration, in editable wording; nothing is queued when there is no number. Synthetic data. */
const assert = require("assert"), G = require("../src/core/governance.js"), CMD = require("../src/core/commands.js"), T = require("../src/core/templates.js");
const TODAY = "2026-12-01", ctx = (role) => G.makeCtx({ id: role, name: role, role }, { today: TODAY, now: TODAY + "T08:00:00Z" });
const fresh = () => ({ members: [], transactions: [], auditLog: [], policy: [], outbox: [], approvalRequests: [] });
let n = 0; const t = (name, fn) => { fn(); n++; console.log("  ok  " + name); };
t("registering a member with a phone queues the welcome text, with their name", () => { const db = fresh(); const m = CMD.run(db, ctx("Admin"), "addMember", { name: "Ruth Namutebi", phone: "0772123456" }); const w = (db.outbox || []).find((o) => o.memberId === m.id && /welcome/.test(o.template || o.key || o.dedupe || JSON.stringify(o))); assert.ok(w, "no welcome queued: " + JSON.stringify(db.outbox)); assert.match(JSON.stringify(w), /Welcome to Sons of Bethel, Ruth Namutebi/); });
t("no phone, nothing queued", () => { const db = fresh(); CMD.run(db, ctx("Admin"), "addMember", { name: "No Phone" }); assert.strictEqual((db.outbox || []).length, 0); });
t("the welcome wording is editable and keeps working with a name", () => { const db = fresh(); T.set(db, ctx("Admin"), { key: "welcome", text: "Karibu {name}! SOB family." }); assert.strictEqual(T.render(db, "welcome", { name: "Grace" }), "Karibu Grace! SOB family."); });
console.log(n + " welcome tests passed");
