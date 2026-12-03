import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore, doc, onSnapshot, runTransaction, getDoc, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig, EVENT } from "./config.js";

export { EVENT };

export const configured = !String(firebaseConfig.projectId).includes("請貼上");
export const app = configured ? initializeApp(firebaseConfig) : null;
export const db = configured ? getFirestore(app) : null;

/** 姓名正規化：去除所有空白 */
export const normName = (s) => String(s || "").replace(/\s+/g, "");

/** 文件 ID = SHA-256("年級|姓名")，同一學生只會對應一筆 */
export async function regId(grade, name) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${grade}|${normName(name)}`));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const STATUS = {
  confirmed: { label: "正取", cls: "ok" },
  waitlist: { label: "候補", cls: "wait" },
  cancelled: { label: "已取消", cls: "off" },
};

export function fmtTime(ts) {
  if (!ts) return "—";
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** 畫 60 個座位（影廳座位圖） */
export function renderSeats(el, confirmed, capacity = EVENT.capacity) {
  const existing = el.querySelectorAll(".seat");
  if (existing.length === capacity) {   // 已畫過：只切換狀態，新點亮的座位才會播動畫
    existing.forEach((s, i) => s.classList.toggle("taken", i < confirmed));
    return;
  }
  const perRow = 10;
  const rows = Math.ceil(capacity / perRow);
  let html = "";
  let n = 0;
  for (let r = 0; r < rows; r++) {
    html += `<div class="seat-row"><span class="row-tag">${String.fromCharCode(65 + r)}</span>`;
    for (let c = 0; c < perRow && n < capacity; c++, n++) {
      if (c === perRow / 2) html += `<span class="aisle"></span>`;
      html += `<span class="seat ${n < confirmed ? "taken" : ""}" style="--i:${n}"></span>`;
    }
    html += `<span class="row-tag">${String.fromCharCode(65 + r)}</span></div>`;
  }
  el.innerHTML = html;
}

export class AppError extends Error {}

/* ============================================================
   家長端操作（登記 / 查詢 / 取消）— 登記頁與後台「系統檢測」共用
   ============================================================ */
export function makeFamilyApi(db) {
  const CAP = EVENT.capacity;
  return {
  watch(cb) {
    return onSnapshot(doc(db, "meta", "counter"),
      (s) => cb(s.exists() ? s.data() : null),
      () => cb(null));
  },
  async register(f) {
    const id = await regId(f.grade, f.studentName);
    const cRef = doc(db, "meta", "counter"), rRef = doc(db, "regs", id), pRef = doc(db, "pii", id);
    return runTransaction(db, async (tx) => {
      const c = await tx.get(cRef);
      if (!c.exists()) throw new AppError("登記系統尚未開放，請稍後再試。");
      const r = await tx.get(rRef);
      if (r.exists() && r.data().status !== "cancelled") {
        throw new AppError(`這位學生已經登記過了（目前狀態：${STATUS[r.data().status].label}，${r.data().tickets} 張）。如需更改張數，請先取消後重新登記。`);
      }
      const cd = c.data();
      const seq = cd.seq + 1;
      const status = cd.waitlist === 0 && cd.confirmed + f.tickets <= CAP ? "confirmed" : "waitlist";
      const now = serverTimestamp();
      tx.set(cRef, {
        confirmed: cd.confirmed + (status === "confirmed" ? f.tickets : 0),
        waitlist: cd.waitlist + (status === "waitlist" ? f.tickets : 0),
        seq, lastId: id, updatedAt: now,
      });
      tx.set(rRef, { status, tickets: f.tickets, seq, updatedAt: now });
      tx.set(pRef, {
        grade: f.grade, studentName: f.studentName, tickets: f.tickets,
        parentName: f.parentName, phone: f.phone, phone4: f.phone.slice(-4),
        status, seq, no: seq, createdAt: now, updatedAt: now,
      });
      return { status, seq };
    });
  },
  async lookup(grade, name) {
    const s = await getDoc(doc(db, "regs", await regId(grade, name)));
    return s.exists() ? s.data() : null;
  },
  async cancel(grade, name, phone4) {
    const id = await regId(grade, name);
    const cRef = doc(db, "meta", "counter"), rRef = doc(db, "regs", id), pRef = doc(db, "pii", id);
    try {
      await runTransaction(db, async (tx) => {
        const c = await tx.get(cRef);
        const r = await tx.get(rRef);
        if (!r.exists() || r.data().status === "cancelled") throw new AppError("查無有效的登記資料。");
        const cd = c.data(), rd = r.data();
        const seq = cd.seq + 1;
        const now = serverTimestamp();
        tx.update(cRef, {
          confirmed: cd.confirmed - (rd.status === "confirmed" ? rd.tickets : 0),
          waitlist: cd.waitlist - (rd.status === "waitlist" ? rd.tickets : 0),
          seq, lastId: id, updatedAt: now,
        });
        tx.update(rRef, { status: "cancelled", seq, updatedAt: now });
        tx.update(pRef, { status: "cancelled", seq, updatedAt: now, proof: phone4 });
      });
    } catch (e) {
      if (e.code === "permission-denied") throw new AppError("手機末四碼與登記資料不符，或已超過取消期限。");
      throw e;
    }
  },
};
}
