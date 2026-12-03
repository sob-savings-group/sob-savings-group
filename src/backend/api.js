/* SOB backend/api — the ONLY entry to the ledger. Every action except login needs a valid server-side session; the role comes from the
   Users sheet; changes happen only through the closed command whitelist (core/commands) run with a server-built ctx; reads are filtered
   by role. There is no "write a whole snapshot" path for ordinary users. env: {ss, lock, now, hash, randomToken, cache} */
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const api = factory(isNode ? require("./store.js") : root.SOB.store, isNode ? require("./auth.js") : root.SOB.auth, isNode ? require("../core/commands.js") : root.SOB.commands,
    isNode ? require("../core/kpis.js") : root.SOB.kpis, isNode ? require("../core/dates.js") : root.SOB.dates, isNode ? require("../core/governance.js") : root.SOB.gov, isNode ? require("../core/airtime.js") : root.SOB.airtime, isNode ? require("../core/notify.js") : root.SOB.notify, isNode ? require("./backup.js") : root.SOB.backup, isNode ? require("../core/reminders.js") : root.SOB.reminders, isNode ? require("../core/content.js") : root.SOB.content);
  if (isNode) module.exports = api; else { root.SOB = root.SOB || {}; root.SOB.api = api; }
})(typeof self !== "undefined" ? self : this, function (S, A, CMD, K, D, G, AT, N, B, RM, CT) {
  const fail = (error) => ({ ok: false, error });
  const gwStatus = (env) => ({ SMS: !!(env.gateways && env.gateways.SMS && env.gateways.SMS.live), WHATSAPP: !!(env.gateways && env.gateways.WHATSAPP && env.gateways.WHATSAPP.live) });
  
  /* What a signed-in user is allowed to SEE. Staff: the ledger (never credentials). Member: only their own records. */
  /* A member's own login must never receive officers' working data. These fields are REMOVED on the server (not hidden by the page); none of them is used to calculate a balance.
     Amounts, dates, types, statuses, the voided flag and everything the engine needs stay. Member statements and the PDF are built only from what is left. */
  const TX_INTERNAL = ["receivedBy", "bankedBy", "createdBy", "approvedBy", "voidReason", "voidedBy", "voidedAt", "sourceRef", "correctionNote", "originalType", "originalDate", "evidence", "baseId", "note"];
  const LOAN_INTERNAL = ["reviewedBy", "approvedBy", "declinedBy", "declineReason", "disbursedBy", "appliedBy", "voidReason", "voidedBy", "interestHistory", "evidence", "note", "registerRef", "createdBy"];
  const GUAR_INTERNAL = ["committedBy", "releaseReason"], YEAR_INTERNAL = ["basis", "evidence", "definedBy", "definedAt", "note"];
  const INTERNAL_TEXT = /correct|void|restor|reclass|adjust|audit|reconcil|reserve|write.?off|offset|error|mistake|duplicate|evidence|register|legacy|migrat|import|placeholder|not established|SOB-\d|\bLN-|\bTX-|\bAPR-|\bAUD-/i;
  const without = (o, keys) => { const c = Object.assign({}, o); keys.forEach((k) => { delete c[k]; }); return c; };
  const memberTx = (t) => { const c = without(t, TX_INTERNAL); const p = String(c.purpose || ""); if (p && (INTERNAL_TEXT.test(p) || p.length > 80) && !/^Part \d+ of \d+ of one loan/.test(p)) c.purpose = ""; return c; };
  function viewFor(db, user, asOf) {
    const base = { schemaVersion: db.schemaVersion, revision: db.revision };
    if (user.role !== "Member") {   // Super Admin, Chairperson, Treasurer, Committee: staff see the ledger (never credentials); only Admin sees users/outbox
      const full = Object.assign({}, base, db, { users: user.role === "Admin" ? (db.users || []).map(A.publicUser) : [] });
      if (user.role !== "Admin") { full.outbox = []; full.reminders = []; }   // loan-reminder history (message texts, follow-ups) is for the Super Admin only
      full.signinStatus = G.can({ role: user.role }, "audit.view") ? (db.users || []).filter((u) => u.memberId).map((u) => ({ memberId: u.memberId, set: !(u.mustChange === true || u.mustChange === "true") })) : [];   // who has chosen a password (no credentials)
      full.outboxSummary = user.role === "Admin" ? N.summary(db) : null;
      if (user.role !== "Admin") full.auditLog = G.can({ role: user.role }, "audit.view") ? db.auditLog : [];
      return full;   // KPIs are NOT precomputed here: the app derives every figure for the chosen date/period from this ledger (core/kpis), so there is one calculation
    }
    const me = user.memberId;
    const mine = (db.loans || []).filter((l) => l.memberId === me);
    const guaranteed = (db.guarantees || []).filter((g) => g.guarantorId === me);
    const guaranteedLoans = (db.loans || []).filter((l) => guaranteed.some((g) => g.loanId === l.id) && l.memberId !== me);
    const loans = mine.concat(guaranteedLoans).filter((l) => !l.voided);
    const related = { [me]: 1 }; (db.guarantees || []).forEach((g) => { if (mine.some((l) => l.id === g.loanId)) related[g.guarantorId] = 1; }); guaranteedLoans.forEach((l) => { related[l.memberId] = 1; });
    return Object.assign({}, base, {
      members: (db.members || []).filter((m) => related[m.id]).map((m) => (m.id === me ? m : { id: m.id, name: m.name, status: m.status })),   // only the member and the people tied to their own loans/guarantees: no other member is disclosed
      transactions: (db.transactions || []).filter((t) => !t.voided && (t.memberId === me || mine.some((l) => l.id === t.loanId))).map(memberTx),   // a cancelled entry counts nowhere, so a member is not sent it (or the fact it was cancelled)
      loans: loans.map((l) => without(l, LOAN_INTERNAL)), guarantees: (db.guarantees || []).filter((g) => g.guarantorId === me || mine.some((l) => l.id === g.loanId)).map((g) => without(g, GUAR_INTERNAL)), securities: (db.securities || []).filter((x) => mine.some((l) => l.id === x.loanId)).map((x) => ({ id: x.id, loanId: x.loanId, kind: x.kind, status: x.status, acceptedCover: x.acceptedCover })), policy: (db.policy || []).filter((p) => p.id === "loan"),
      loanPurposes: G.listOptions(db, "loan.Purpose"),   // only the wording of the loan purposes on offer: no other configuration is sent
      yearCycles: (db.yearCycles || []).map((c) => without(c, YEAR_INTERNAL)), shareOutEvents: [], profitDistributions: [], yearOpenings: (db.yearOpenings || []).filter((o) => !o.voided && o.memberId === me).map((o) => ({ id: o.id, year: o.year, memberId: o.memberId, amount: o.amount, date: o.date })), auditLog: [], users: [], requests: [], airtimeRequests: (db.airtimeRequests || []).filter((r) => r.memberId === me), airtime: me ? AT.eligibility(db, me, asOf) : null, outbox: [], reconciliations: [], smsFailures: [], legacyAdministration: [], contentItems: CT.published(db, asOf || new Date().toISOString().slice(0, 10)).map((c) => without(c, ["createdBy", "updatedBy", "seedKey"]))   // members read only what is published today, never drafts
    });
  }

  /* Sign-in activity goes into the same audit trail as every other action. It is best-effort: if it cannot be written, the sign-in itself is never blocked. Never records a password or a code. */
  function logEvent(env, action, id, role, reason) {
    try {
      env.lock.waitLock(5000);
      try { const now = env.now(); S.appendOne(env.ss, "auditLog", { id: "AUD-" + String(env.randomToken ? env.randomToken() : now).slice(0, 10), timestamp: now, date: D.todayISO(), entityType: "Sign-in", entityId: String(id || "").slice(0, 40), action, previousValue: null, newValue: null, by: String(id || "").slice(0, 40), role: role || "", reason: reason || "" }); }
      finally { env.lock.releaseLock(); }
    } catch (e) { /* never block a sign-in */ }
  }
  function handle(env, body) {
    if (!body || typeof body !== "object") return fail("INVALID_REQUEST");
    try {
      if (body.action === "ping") return { ok: true, pong: true };
      if (body.action === "login") {
        const lr = A.login(env, { users: S.readCollection(env.ss, "users"), members: S.readCollection(env.ss, "members") }, body.id, body.pin);
        if (lr && lr.ok && lr.user) logEvent(env, "Signed in", lr.user.id, lr.user.role, lr.user.readOnly ? "View-only (SOB ID and name)" : ""); else logEvent(env, "Sign-in failed", body.id, "", String((lr && lr.error) || "").split(":")[0]);
        return lr;
      }
      /* Verification codes (public, no session): sent to the email on record, or by SMS when there is no email. The reply is the same whether or not the details matched. */
      if (body.action === "otpStart") {
        const r = A.otpStart(env, { users: S.readCollection(env.ss, "users"), members: S.readCollection(env.ss, "members") }, body.id, body.contact);
        const generic = { ok: true, message: "If those details match a member, a code has been sent to the email on record (or by SMS if there is no email). It works for 10 minutes." };
        if (r.send) logEvent(env, "Code requested", body.id, "", r.send.channel);
        if (!r.send) return generic;
        if (r.send.channel === "email") { try { if (!env.mail) throw new Error("no mail"); env.mail(r.send.to, r.send.subject, r.send.body); } catch (e) { return fail("EMAIL_UNAVAILABLE: the email could not be sent. Ask the Secretary for help"); } }
        else { const sms = env.gateways && env.gateways.SMS, to = N.normalizePhone(r.send.to); if (!sms || !sms.live || !to) return fail("SMS_UNAVAILABLE: the text message could not be sent. Ask the Secretary for help"); const x = sms.send({ to, body: r.send.body }); if (!x || !x.ok) return fail("SMS_UNAVAILABLE: the text message could not be sent. Ask the Secretary for help"); }
        return generic;
      }
      if (body.action === "otpVerify") {   // the code proves the contact; the member chooses a password (first time or forgotten)
        env.lock.waitLock(20000);
        try {
          const users = S.readCollection(env.ss, "users"), r = A.otpVerify(env, { users, members: S.readCollection(env.ss, "members") }, body.id, body.code, body.password);
          if (!r.ok) { const bc = String(r.error || "").split(":")[0]; env.lock.releaseLock(); logEvent(env, "Wrong or expired code", body.id, "", bc); env.lock.waitLock(20000); return r; }
          S.writeCollection(env.ss, "users", users);
          try { S.appendOne(env.ss, "auditLog", { id: "AUD-" + String(env.randomToken()).slice(0, 10), timestamp: env.now(), date: D.todayISO(), entityType: "Sign-in", entityId: r.user.id, action: "Password set (registered or reset)", previousValue: null, newValue: null, by: r.user.id, role: r.user.role, reason: "Verified by a code sent to " + (r.proved || "the contact on record") }); } catch (e) { /* best effort */ }
          /* typing the code that was sent to the member's phone proves that phone: remember it, for the number as it is now */
          if (r.proved === "phone") { try { const mem = S.readCollection(env.ss, "members"), m = mem.find((x) => x.id === r.memberId), no = m && N.normalizePhone(m.phone); if (m && no) { m.phoneConfirmed = D.todayISO(); m.phoneConfirmedNo = no; m.phoneConfirmedBy = "member (code)"; S.writeCollection(env.ss, "members", mem); } } catch (e) { /* the sign-in still succeeds */ } }
          return { ok: true, token: r.token, user: r.user };
        } finally { env.lock.releaseLock(); }
      }
      const usersDb = { users: S.readCollection(env.ss, "users") };
      const user = A.session(env, usersDb, body.token);
      if (!user) return fail("UNAUTHENTICATED");
      const asOf = D.todayISO();

      if (user.readOnly && !["whoami", "getLedger", "logout"].includes(body.action)) return fail("READ_ONLY: you signed in with your name, which is view-only. Sign out and use your PIN to do this");
      if (user.mustChangePin && !["setPin", "logout", "whoami"].includes(body.action)) return fail("PIN_CHANGE_REQUIRED: set your own PIN before continuing");
      if (body.action === "logout") { A.logout(env, body.token); return { ok: true }; }
      if (body.action === "whoami") return { ok: true, user };
      if (body.action === "getLedger") { const db = S.readAll(env.ss); return { ok: true, user, db: viewFor(db, user, asOf) }; }

      if (body.action === "command") {
        env.lock.waitLock(20000);
        try {
          const db = S.readAll(env.ss);
          const ctx = G.makeCtx({ id: user.id, name: user.name, role: user.role, memberId: user.memberId });  // identity from the SESSION only
          const before = JSON.parse(JSON.stringify(db));
          const result = CMD.run(db, ctx, body.name, body.args);
          /* automatic SMS receipts: any receipt this command queued is sent now if the SMS gateway is live (otherwise cancelled with the reason). Never blocks or undoes the financial command. */
          try {
            const had = new Set((before.outbox || []).map((m) => m.id)), fresh = (db.outbox || []).filter((m) => !had.has(m.id) && m.template === "transactionReceipt").map((m) => m.id);
            if (fresh.length) RM.sendReceipts(db, G.makeCtx({ id: "AUTO", name: "SMS receipts", role: "Admin" }), env.gateways || {}, fresh);
          } catch (e) { /* receipts are best-effort */ }
          S.guardNoLoss(before, db);
          const changedSheets = S.writeChanged(env.ss, before, db);
          const rev = Number(S.readMeta(env.ss).revision || 0) + 1;
          S.writeMeta(env.ss, { revision: rev, schemaVersion: db.schemaVersion || 2, seq: db.seq || 0, lastWrite: env.now() });
          db.revision = rev;
          return { ok: true, result: result === undefined ? null : JSON.parse(JSON.stringify(result)), db: viewFor(db, user, asOf), changed: changedSheets.length > 0, sheets: changedSheets };
        } finally { env.lock.releaseLock(); }
      }

      if (body.action === "systemStatus") {   // officers only; reports facts about the server, never a key or token
        if (!["Admin", "Chairperson", "Treasurer"].includes(user.role)) return fail("FORBIDDEN");
        let facts = {}; try { facts = typeof env.diag === "function" ? env.diag() : {}; } catch (e) { facts = { diagError: String((e && e.message) || e).slice(0, 80) }; }
        let backups = []; try { backups = B.list(env.ss).slice(0, 3); } catch (e) {}
        return { ok: true, facts, backups };
      }
      if (body.action === "gatewayStatus") { if (user.role !== "Admin") return fail("FORBIDDEN"); return { ok: true, live: gwStatus(env), note: "No channel is live unless real gateway credentials are configured AND a live test has passed." }; }
      if (body.action === "dispatchOutbox") {   // Admin only; with no live gateway this only marks messages DRY_RUN (rendered, NOT sent)
        env.lock.waitLock(20000);
        try {
          const db = S.readAll(env.ss); const ctx = G.makeCtx({ id: user.id, name: user.name, role: user.role, memberId: user.memberId });
          const before = JSON.parse(JSON.stringify(db));
          const result = N.dispatch(db, ctx, env.gateways || {}, { limit: 100, ids: Array.isArray(body.ids) ? body.ids.slice(0, 20) : null });
          S.writeChanged(env.ss, before, db);
          return { ok: true, result, live: gwStatus(env), summary: N.summary(db) };
        } finally { env.lock.releaseLock(); }
      }
      /* Backups (Admin only). exportBackup streams a verified, credential-free export for offline safekeeping; restore is NOT a web action. */
      if (["backupNow", "listBackups", "exportBackup", "verifyBackup"].includes(body.action)) {
        if (user.role !== "Admin") return fail("FORBIDDEN: only Admin may use backups");
        env.lock.waitLock(20000);
        try {
          if (body.action === "backupNow") return Object.assign({ ok: true }, B.snapshot(env.ss, env, "manual by " + user.id, { force: !!body.force }));
          if (body.action === "listBackups") return { ok: true, backups: B.list(env.ss) };
          if (body.action === "exportBackup") return { ok: true, backup: B.makeExport(env, S.readAll(env.ss), "export by " + user.id) };
          const r = B.read(env.ss, env, body.id); return r.ok ? { ok: true, id: r.id, revision: r.revision, counts: r.counts } : fail(r.error);
        } finally { env.lock.releaseLock(); }
      }
      if (body.action === "emailStart") {
        const r = A.emailStart(env, { users: S.readCollection(env.ss, "users"), members: S.readCollection(env.ss, "members") }, user, body.email); if (!r.ok) return r;
        try { env.mail(r.send.to, r.send.subject, r.send.body); } catch (e) { return fail("EMAIL_UNAVAILABLE: the email could not be sent. Ask the Secretary for help"); }
        return { ok: true, message: "A code was sent to " + r.send.to };
      }
      if (body.action === "emailVerify") {
        env.lock.waitLock(20000);
        try {
          const members = S.readCollection(env.ss, "members"), users = S.readCollection(env.ss, "users"), r = A.emailVerify(env, { users, members }, user, body.code); if (!r.ok) return r;
          const db = S.readAll(env.ss), before = JSON.parse(JSON.stringify(db)), ctx = G.makeCtx({ id: user.id, name: user.name, role: user.role, memberId: user.memberId });
          const m = db.members.find((x) => x.id === user.memberId), u = db.users.find((x) => x.id === user.id), old = (m && m.email) || (u && u.email) || "";
          if (m) m.email = r.email; else if (u) u.email = r.email; else return fail("NOT_FOUND");
          G.audit(db, ctx, "Member", user.memberId || user.id, "Email on record changed", { email: old }, { email: r.email }, "Verified by code sent to the new address");
          S.writeChanged(env.ss, before, db); return { ok: true, email: r.email };
        } finally { env.lock.releaseLock(); }
      }
      if (body.action === "setPin") {   // self-service (old PIN needed) or Admin for anyone
        env.lock.waitLock(20000);
        try {
          const users = S.readCollection(env.ss, "users");
          const t = A.setPin(env, { users }, user, body.userId || user.id, body.newPin, body.oldPin);
          S.writeCollection(env.ss, "users", users); return { ok: true, id: t.id };
        } finally { env.lock.releaseLock(); }
      }
      if (body.action === "createUser") {   // Admin only
        if (user.role !== "Admin") return fail("FORBIDDEN: only Admin may create users");
        env.lock.waitLock(20000);
        try {
          const users = S.readCollection(env.ss, "users"); const o = body.user || {};
          if (A.findUser({ users }, o.id)) return fail("EXISTS: user id already used");
          if (o.role === "Member" && !S.readCollection(env.ss, "members").some((m) => m.id === o.memberId)) return fail("UNKNOWN_MEMBER");
          users.push(A.makeUser(env, Object.assign({}, o, { mustChange: true }))); S.writeCollection(env.ss, "users", users); return { ok: true };
        } finally { env.lock.releaseLock(); }
      }
      if (body.action === "disableUser") {
        if (user.role !== "Admin") return fail("FORBIDDEN: only Admin may disable users");
        env.lock.waitLock(20000);
        try { const users = S.readCollection(env.ss, "users"); const t = users.find((u) => u.id === body.userId); if (!t) return fail("NOT_FOUND");
          if (t.id === user.id) return fail("INVALID: you cannot disable yourself"); t.status = "Disabled"; S.writeCollection(env.ss, "users", users); return { ok: true }; }
        finally { env.lock.releaseLock(); }
      }
      /* Bulk-load pre-hashed sign-ins produced offline by tools/provision-users (no plain PIN ever reaches the server or the Sheet). Admin only. */
      if (body.action === "importUsers") {
        if (user.role !== "Admin") return fail("FORBIDDEN: only Admin may import users");
        env.lock.waitLock(20000);
        try {
          const users = S.readCollection(env.ss, "users"), members = S.readCollection(env.ss, "members"), added = [];
          (body.users || []).forEach((u) => {
            if (!/^[0-9a-f]{64}$/.test(String(u.pinHash)) || !u.salt || !A.ROLES.includes(u.role)) throw new Error("INVALID: malformed user " + u.id);
            if (u.role === "Member" && !members.some((m) => m.id === u.memberId)) throw new Error("UNKNOWN_MEMBER: " + u.memberId);
            if (A.findUser({ users }, u.id)) throw new Error("EXISTS: " + u.id);
            users.push({ id: u.id, name: u.name || u.id, role: u.role, memberId: u.memberId || "", phone: u.phone || "", status: "Active", salt: u.salt, pinHash: u.pinHash, mustChange: u.mustChange !== false }); added.push(u.id);
          });
          S.writeCollection(env.ss, "users", users); return { ok: true, added: added.length };
        } finally { env.lock.releaseLock(); }
      }
      /* One-time migration: Admin only, and only into an EMPTY ledger. Never available once data exists. */
      if (body.action === "importSnapshot") {
        if (user.role !== "Admin") return fail("FORBIDDEN: only Admin may import");
        env.lock.waitLock(20000);
        try {
          const cur = S.readAll(env.ss);
          if (cur.transactions.length || cur.loans.length || cur.members.length) return fail("NOT_EMPTY: import is only allowed into an empty ledger");
          if (!body.db) return fail("INVALID: db missing");
          S.writeAll(env.ss, body.db); S.writeMeta(env.ss, { revision: 1, schemaVersion: body.db.schemaVersion || 2, seq: body.db.seq || 0, lastWrite: env.now() });
          return { ok: true, revision: 1 };
        } finally { env.lock.releaseLock(); }
      }
      /* Removes DEMO/sample records only. Refused unless EVERY member in the ledger is a known demo name and NONE is a real one; a forced, verified backup is taken first.
         Real or mixed ledgers are never touched. After this the (empty) ledger accepts the real-records import. */
      if (body.action === "purgeDemoLedger") {
        if (user.role !== "Admin") return fail("FORBIDDEN: only Admin may remove demo data");
        if (body.confirm !== "REMOVE DEMO DATA") return fail("INVALID: confirmation phrase missing");
        env.lock.waitLock(20000);
        try {
          const cur = S.readAll(env.ss), demo = new Set((body.demoNames || []).map((x) => String(x).trim().toLowerCase())), real = new Set((body.realNames || []).map((x) => String(x).trim().toLowerCase()));
          if (!demo.size) return fail("INVALID: demoNames missing");
          const nm = (m) => String(m.name || "").trim().toLowerCase();
          if (!cur.members.length && !cur.transactions.length && !cur.loans.length) return { ok: true, purged: false, note: "ledger already empty" };
          if (cur.members.some((m) => real.has(nm(m)))) return fail("REFUSED: the ledger contains real SOB members; nothing was removed");
          if (!cur.members.length || !cur.members.every((m) => demo.has(nm(m)))) return fail("REFUSED: not every member is a known demo record; nothing was removed");
          const bk = B.snapshot(env.ss, env, "before demo data removal by " + user.id, { force: true });
          const counts = { members: cur.members.length, transactions: cur.transactions.length, loans: cur.loans.length };
          Object.keys(S.COLLECTIONS).forEach((k) => { if (k !== "users") S.writeCollection(env.ss, k, []); });
          S.writeMeta(env.ss, { revision: 0, schemaVersion: cur.schemaVersion || 2, seq: 0, lastWrite: env.now() });
          return { ok: true, purged: true, removed: counts, backup: bk.id };
        } finally { env.lock.releaseLock(); }
      }
      return fail("UNKNOWN_ACTION");
    } catch (e) { return fail(String((e && e.message) || e)); }
  }
  return { handle, viewFor };
});
