import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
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
