import { db, configured, EVENT, regId, normName, STATUS, renderSeats } from "./common.js";
import {
  doc, onSnapshot, runTransaction, getDoc, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const $ = (id) => document.getElementById(id);
const CAP = EVENT.capacity;
const regDeadline = new Date(EVENT.regDeadline);
const cancelDeadline = new Date(EVENT.cancelDeadline);

class AppError extends Error {}

/* ============================================================
   後端：Firestore（正式）或記憶體（預覽模式）
   ============================================================ */
const real = {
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

// 預覽模式：資料只存在記憶體，方便先看介面
const demo = (() => {
  const counter = { confirmed: 41, waitlist: 0, seq: 23 };
  const regs = new Map();
  let listener = () => {};
  const emit = () => listener({ ...counter });
  return {
    watch(cb) { listener = cb; setTimeout(emit, 300); },
    async register(f) {
      await new Promise((r) => setTimeout(r, 600));
      const id = await regId(f.grade, f.studentName);
      const old = regs.get(id);
      if (old && old.status !== "cancelled") throw new AppError(`這位學生已經登記過了（目前狀態：${STATUS[old.status].label}，${old.tickets} 張）。`);
      const status = counter.waitlist === 0 && counter.confirmed + f.tickets <= CAP ? "confirmed" : "waitlist";
      counter[status === "confirmed" ? "confirmed" : "waitlist"] += f.tickets;
      const seq = ++counter.seq;
      regs.set(id, { status, tickets: f.tickets, seq, phone4: f.phone.slice(-4) });
      emit();
      return { status, seq };
    },
    async lookup(grade, name) { return regs.get(await regId(grade, name)) || null; },
    async cancel(grade, name, phone4) {
      const r = regs.get(await regId(grade, name));
      if (!r || r.status === "cancelled") throw new AppError("查無有效的登記資料。");
      if (r.phone4 !== phone4) throw new AppError("手機末四碼與登記資料不符，或已超過取消期限。");
      counter[r.status === "confirmed" ? "confirmed" : "waitlist"] -= r.tickets;
      r.status = "cancelled"; counter.seq++;
      emit();
    },
  };
})();

const api = configured ? real : demo;
if (!configured) $("demoBanner").classList.remove("hide");

/* ============================================================
   畫面切換：網址 #admin → 主任後台（後台程式第一次進入時才載入）
   ============================================================ */
let adminLoaded = false;
function route() {
  const isAdmin = location.hash === "#admin";
  $("publicView").classList.toggle("hide", isAdmin);
  $("adminView").classList.toggle("hide", !isAdmin);
  document.body.classList.toggle("admin", isAdmin);
  document.title = isAdmin ? "《超人再起》取票統計｜主任後台" : "《超人再起》公益包場｜電影票登記";
  if (isAdmin && !adminLoaded) { adminLoaded = true; import("./admin.js"); }
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);
route();

/* ============================================================
   即時名額
   ============================================================ */
$("cap").textContent = CAP;
const fmtDeadline = (d) => `${d.getFullYear() - 1911} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
$("deadlineText").textContent = `報名截止：${fmtDeadline(regDeadline)}`;

let lastCounter = null;
api.watch((c) => {
  lastCounter = c;
  const confirmed = c ? c.confirmed : 0;
  const remain = Math.max(0, CAP - confirmed);
  $("remain").textContent = c ? remain : "—";
  $("taken").textContent = c ? confirmed : "—";
  $("wait").textContent = c ? c.waitlist : "—";
  $("meter").style.width = `${(confirmed / CAP) * 100}%`;
  renderSeats($("seats"), confirmed);
  updateOpenState();
});

function updateOpenState() {
  const pill = $("openState");
  const closed = Date.now() >= regDeadline;
  const full = lastCounter && (lastCounter.confirmed >= CAP || lastCounter.waitlist > 0);
  if (closed) { pill.className = "pill closed"; pill.textContent = "登記已截止"; }
  else if (!lastCounter) { pill.className = "pill off"; pill.textContent = "尚未開放登記"; }
  else if (full) { pill.className = "pill wait"; pill.textContent = "正取已額滿，開放候補登記"; }
  else { pill.className = "pill ok"; pill.textContent = "登記開放中"; }
  $("submitBtn").disabled = closed;
  $("submitBtn").textContent = closed ? "登記已截止" : full ? "登記候補" : "送出登記";
}
setInterval(updateOpenState, 30000);

/* ============================================================
   頁籤
   ============================================================ */
document.querySelectorAll(".tabs button").forEach((b) => {
  b.addEventListener("click", () => {
    document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("on", x === b));
    $("tab-reg").classList.toggle("hide", b.dataset.tab !== "reg");
    $("tab-lookup").classList.toggle("hide", b.dataset.tab !== "lookup");
  });
});

for (const sel of [$("grade"), $("lGrade")]) {
  sel.insertAdjacentHTML("beforeend", EVENT.grades.map((g) => `<option>${g}</option>`).join(""));
}

function showMsg(el, text, kind = "err") {
  el.className = `msg show ${kind}`;
  el.textContent = text;
}
const hideMsg = (el) => { el.className = "msg"; };

/* ============================================================
   登記
   ============================================================ */
$("phone").addEventListener("input", (e) => { e.target.value = e.target.value.replace(/\D/g, "").slice(0, 10); });
$("cPhone4").addEventListener("input", (e) => { e.target.value = e.target.value.replace(/\D/g, "").slice(0, 4); });

$("regForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  hideMsg($("regMsg"));
  document.querySelectorAll("#regForm .field").forEach((f) => f.classList.remove("bad"));

  const f = {
    grade: $("grade").value,
    studentName: normName($("studentName").value),
    tickets: Number(document.querySelector("input[name=tickets]:checked")?.value || 0),
    parentName: normName($("parentName").value),
    phone: $("phone").value.trim(),
  };
  const bad = [];
  if (!f.grade) bad.push("grade");
  if (f.studentName.length < 2) bad.push("studentName");
  if (f.parentName.length < 2) bad.push("parentName");
  if (!/^09\d{8}$/.test(f.phone)) bad.push("phone");
  if (bad.length) {
    bad.forEach((id) => $(id).closest(".field").classList.add("bad"));
    return showMsg($("regMsg"), bad.includes("phone") && bad.length === 1 ? "手機號碼格式應為 09 開頭共 10 碼。" : "請完整填寫標示 * 的欄位（姓名至少 2 個字）。");
  }
  if (!$("agree").checked) return showMsg($("regMsg"), "請勾選確認已閱讀注意事項。");
  if (Date.now() >= regDeadline) return showMsg($("regMsg"), "報名時間已截止。");

  const btn = $("submitBtn");
  btn.disabled = true; btn.textContent = "登記中…";
  try {
    const r = await api.register(f);
    showResult(f, r);
  } catch (err) {
    console.error(err);
    showMsg($("regMsg"), err instanceof AppError ? err.message
      : err.code === "permission-denied" ? "登記未成功：可能已超過報名期限，或資料格式不符。"
      : "網路忙碌中，登記未完成，請稍後再試一次。");
  } finally {
    updateOpenState();
  }
});

function showResult(f, r) {
  $("regForm").classList.add("hide");
  const st = STATUS[r.status];
  $("rStatus").className = `pill ${st.cls}`;
  $("rStatus").textContent = r.status === "confirmed" ? "正取 · 登記成功" : "候補登記";
  $("rSeq").textContent = `No. ${String(r.seq).padStart(3, "0")}`;
  $("rTickets").textContent = `${f.tickets} 張`;
  $("rStudent").textContent = `${f.grade} ${f.studentName}`;
  $("rParent").textContent = f.parentName;
  $("rNote").textContent = r.status === "confirmed"
    ? "當天 15:30 起請至影廳外接待桌，報學生姓名領票。若無法出席，請回本頁「查詢・取消」釋出名額。"
    : "目前正取名額已滿，您已列入候補。若有名額釋出，將依登記順序遞補，學校會另行通知。";
  $("result").classList.add("show");
  $("formCard").scrollIntoView({ behavior: "smooth", block: "start" });
}

$("againBtn").addEventListener("click", () => {
  $("regForm").reset();
  $("result").classList.remove("show");
  $("regForm").classList.remove("hide");
  updateOpenState();
});

/* ============================================================
   查詢 / 取消
   ============================================================ */
let lookupKey = null;
$("lookupForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  hideMsg($("lookupMsg"));
  $("lookupResult").classList.remove("show");
  const grade = $("lGrade").value, name = normName($("lName").value);
  if (!grade || name.length < 2) return showMsg($("lookupMsg"), "請選擇年級並填寫學生姓名。");
  try {
    const r = await api.lookup(grade, name);
    if (!r) return showMsg($("lookupMsg"), "查無登記資料，請確認年級與姓名是否與登記時相同。", "info");
    lookupKey = { grade, name };
    const st = STATUS[r.status];
    $("lWho").textContent = `${grade} ${name}`;
    $("lStatus").className = `pill ${st.cls}`;
    $("lStatus").textContent = st.label;
    $("lTickets").textContent = r.status === "cancelled" ? "" : `${r.tickets} 張`;
    $("cancelForm").classList.toggle("hide", r.status === "cancelled" || Date.now() >= cancelDeadline);
    $("cPhone4").value = "";
    $("lookupResult").classList.add("show");
  } catch (err) {
    console.error(err);
    showMsg($("lookupMsg"), "查詢失敗，請稍後再試。");
  }
});

$("cancelForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  hideMsg($("lookupMsg"));
  const p4 = $("cPhone4").value;
  if (!/^\d{4}$/.test(p4)) return showMsg($("lookupMsg"), "請輸入 4 位數字。");
  if (!confirm(`確定要取消「${lookupKey.grade} ${lookupKey.name}」的登記嗎？取消後名額將釋出給其他家庭。`)) return;
  try {
    await api.cancel(lookupKey.grade, lookupKey.name, p4);
    showMsg($("lookupMsg"), "已取消登記，謝謝您把名額留給需要的人。", "good");
    $("lStatus").className = "pill off"; $("lStatus").textContent = "已取消"; $("lTickets").textContent = "";
    $("cancelForm").classList.add("hide");
  } catch (err) {
    console.error(err);
    showMsg($("lookupMsg"), err instanceof AppError ? err.message : "取消未完成，請稍後再試。");
  }
});
