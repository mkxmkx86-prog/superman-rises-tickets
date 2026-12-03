// Firestore 安全規則測試
// 執行：在專案根目錄  firebase emulators:exec --only firestore "npm --prefix tests test"
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  initializeTestEnvironment, assertSucceeds, assertFails,
} from "@firebase/rules-unit-testing";
import {
  doc, getDoc, setDoc, runTransaction, serverTimestamp, collection, getDocs, updateDoc,
} from "firebase/firestore";

const CAP = 60;
const ADMIN = { email: "9462000@hnes.ylc.edu.tw", email_verified: true };
const id = (g, n) => createHash("sha256").update(`${g}|${n}`).digest("hex");

let env;
before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-superman",
    firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"), host: "127.0.0.1", port: 8080 },
  });
});
after(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await assertSucceeds(setDoc(doc(adminDb(), "meta", "counter"),
    { confirmed: 0, waitlist: 0, seq: 0, lastId: "admin", updatedAt: serverTimestamp() }));
});

const pub = () => env.unauthenticatedContext().firestore();
const adminDb = () => env.authenticatedContext("admin", ADMIN).firestore();

// ---- 與 js/app.js 相同的家長端操作 ----
async function register(db, f, override = {}) {
  const rid = id(f.grade, f.studentName);
  const cRef = doc(db, "meta", "counter"), rRef = doc(db, "regs", rid), pRef = doc(db, "pii", rid);
  return runTransaction(db, async (tx) => {
    const cd = (await tx.get(cRef)).data();
    const seq = cd.seq + 1;
    const status = override.status ?? (cd.waitlist === 0 && cd.confirmed + f.tickets <= CAP ? "confirmed" : "waitlist");
    const now = serverTimestamp();
    tx.set(cRef, {
      confirmed: cd.confirmed + (status === "confirmed" ? f.tickets : 0) + (override.extra ?? 0),
      waitlist: cd.waitlist + (status === "waitlist" ? f.tickets : 0),
      seq, lastId: rid, updatedAt: now,
    });
    tx.set(rRef, { status, tickets: f.tickets, seq, updatedAt: now });
    tx.set(pRef, {
      grade: f.grade, studentName: f.studentName, tickets: f.tickets, parentName: f.parentName,
      phone: f.phone, phone4: f.phone.slice(-4), status, seq, no: seq, createdAt: now, updatedAt: now,
    });
    return status;
  });
}
async function cancel(db, grade, name, phone4) {
  const rid = id(grade, name);
  const cRef = doc(db, "meta", "counter"), rRef = doc(db, "regs", rid), pRef = doc(db, "pii", rid);
  return runTransaction(db, async (tx) => {
    const cd = (await tx.get(cRef)).data();
    const rd = (await tx.get(rRef)).data();
    const seq = cd.seq + 1, now = serverTimestamp();
    tx.update(cRef, {
      confirmed: cd.confirmed - (rd.status === "confirmed" ? rd.tickets : 0),
      waitlist: cd.waitlist - (rd.status === "waitlist" ? rd.tickets : 0),
      seq, lastId: rid, updatedAt: now,
    });
    tx.update(rRef, { status: "cancelled", seq, updatedAt: now });
    tx.update(pRef, { status: "cancelled", seq, updatedAt: now, proof: phone4 });
  });
}
const fam = (n, tickets = 2, grade = "三年級") => ({ grade, studentName: `學生${n}`, tickets, parentName: `家長${n}`, phone: `09${String(10000000 + n)}` });
const counter = async () => (await getDoc(doc(adminDb(), "meta", "counter"))).data();

test("正常登記為正取，計數器正確", async () => {
  assert.equal(await assertSucceeds(register(pub(), fam(1, 2))), "confirmed");
  assert.equal(await assertSucceeds(register(pub(), fam(2, 1))), "confirmed");
  const c = await counter();
  assert.equal(c.confirmed, 3); assert.equal(c.waitlist, 0); assert.equal(c.seq, 2);
});

test("同年級同姓名不可重複登記", async () => {
  await assertSucceeds(register(pub(), fam(1)));
  await assertFails(register(pub(), fam(1)));
});

test("竄改計數器或狀態會被擋下", async () => {
  await assertFails(register(pub(), fam(1, 2), { extra: -2 }));       // 偷少算票數
  await assertFails(register(pub(), { ...fam(2), tickets: 3 }));     // 超過 2 張
  await assertFails(register(pub(), { ...fam(3), phone: "12345" })); // 電話格式錯
});

test("個資不可被一般人讀取，狀態可單筆查詢", async () => {
  await register(pub(), fam(1));
  const rid = id("三年級", "學生1");
  await assertFails(getDoc(doc(pub(), "pii", rid)));
  await assertFails(getDocs(collection(pub(), "regs")));
  await assertSucceeds(getDoc(doc(pub(), "regs", rid)));
  const other = env.authenticatedContext("x", { email: "someone@gmail.com", email_verified: true }).firestore();
  await assertFails(getDocs(collection(other, "pii")));
  await assertSucceeds(getDocs(collection(adminDb(), "pii")));
});

test("額滿轉候補；有人候補時新登記不可插隊成正取", async () => {
  for (let i = 1; i <= 29; i++) await register(pub(), fam(i, 2)); // 58 張
  assert.equal(await register(pub(), fam(30, 2)), "confirmed");    // 60 張
  assert.equal(await register(pub(), fam(31, 1)), "waitlist");
  await assertFails(register(pub(), fam(32, 1), { status: "confirmed" })); // 偷標正取
  await cancel(pub(), "三年級", "學生1", fam(1).phone.slice(-4));      // 釋出 2 張
  let c = await counter();
  assert.equal(c.confirmed, 58); assert.equal(c.waitlist, 1);
  await assertFails(register(pub(), fam(33, 1), { status: "confirmed" })); // 仍有人候補 → 不可插隊
  assert.equal(await register(pub(), fam(34, 1)), "waitlist");
});

test("取消需正確手機末四碼；取消後可重新登記", async () => {
  await register(pub(), fam(1, 2));
  await assertFails(cancel(pub(), "三年級", "學生1", "0000"));
  await assertSucceeds(cancel(pub(), "三年級", "學生1", fam(1).phone.slice(-4)));
  assert.equal((await counter()).confirmed, 0);
  await assertFails(cancel(pub(), "三年級", "學生1", fam(1).phone.slice(-4))); // 不可重複取消
  assert.equal(await assertSucceeds(register(pub(), { ...fam(1), tickets: 1 })), "confirmed");
  assert.equal((await counter()).confirmed, 1);
});

// 與 js/admin.js changeStatus 相同
async function adminChange(db, rid, to) {
  const cRef = doc(db, "meta", "counter");
  await runTransaction(db, async (tx) => {
    const c = (await tx.get(cRef)).data();
    const p = (await tx.get(doc(db, "pii", rid))).data();
    const d = { confirmed: c.confirmed, waitlist: c.waitlist };
    if (p.status !== "cancelled") d[p.status] -= p.tickets;
    if (to !== "cancelled") d[to] += p.tickets;
    const now = serverTimestamp();
    tx.update(cRef, { ...d, seq: c.seq + 1, lastId: "admin", updatedAt: now });
    tx.update(doc(db, "regs", rid), { status: to, updatedAt: now });
    tx.update(doc(db, "pii", rid), { status: to, updatedAt: now });
  });
}

test("後台遞補流程：取消→遞補候補→家長仍可正常登記與取消", async () => {
  for (let i = 1; i <= 30; i++) await register(pub(), fam(i, 2));   // 60 張滿
  assert.equal(await register(pub(), fam(31, 2)), "waitlist");
  await assertSucceeds(adminChange(adminDb(), id("三年級", "學生1"), "cancelled"));
  await assertSucceeds(adminChange(adminDb(), id("三年級", "學生31"), "confirmed"));
  let c = await counter();
  assert.equal(c.confirmed, 60); assert.equal(c.waitlist, 0);
  assert.equal(await assertSucceeds(register(pub(), fam(32, 1))), "waitlist");
  await assertSucceeds(cancel(pub(), "三年級", "學生31", fam(31).phone.slice(-4)));  // 被遞補者自行取消
  c = await counter();
  assert.equal(c.confirmed, 58); assert.equal(c.waitlist, 1);
  await assertFails(adminChange(pub(), id("三年級", "學生32"), "confirmed"));       // 一般人不能用後台流程
});

test("管理者可遞補、改狀態；一般人不可", async () => {
  await register(pub(), fam(1, 2));
  const rid = id("三年級", "學生1");
  await assertFails(updateDoc(doc(pub(), "regs", rid), { status: "cancelled" }));
  await assertFails(setDoc(doc(pub(), "meta", "counter"), { confirmed: 0, waitlist: 0, seq: 99, lastId: "x", updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(adminDb(), "pii", rid), { status: "cancelled" }));
  await assertSucceeds(updateDoc(doc(adminDb(), "regs", rid), { status: "cancelled" }));
});
