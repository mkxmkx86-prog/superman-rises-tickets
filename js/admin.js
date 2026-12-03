import { app, db, configured, EVENT, STATUS, fmtTime, esc, renderBulbs, makeFamilyApi, AppError, regId } from "./common.js";
import { firebaseConfig } from "./config.js";
import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, collection, doc, onSnapshot, runTransaction, setDoc, serverTimestamp, getDocs, getDoc, deleteDoc,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const $ = (id) => document.getElementById(id);
const CAP = EVENT.capacity;
let rows = [];          // pii 名單（含 id）
let counter = null;
let filter = "all";

/* ---------------- 共用 ---------------- */
function toast(t) {
  const el = $("toast");
  el.textContent = t;
  el.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove("show"), 2600);
}
const ms = (r) => (r.createdAt?.toMillis ? r.createdAt.toMillis() : +r.createdAt || 0);
const byOrder = (a, b) => ms(a) - ms(b) || (a.no || 0) - (b.no || 0);
const sumBy = (list, st) => list.filter((r) => r.status === st).reduce((s, r) => s + r.tickets, 0);

/* ============================================================
   後端：Firestore 或示範資料
   ============================================================ */
const real = {
  async changeStatus(r, to) {
    const cRef = doc(db, "meta", "counter");
    await runTransaction(db, async (tx) => {
      const c = (await tx.get(cRef)).data();
      const p = (await tx.get(doc(db, "pii", r.id))).data();
      if (p.status !== r.status) throw new Error("資料已被更新，請重新操作。");
      const d = { confirmed: c.confirmed, waitlist: c.waitlist };
      if (p.status !== "cancelled") d[p.status] -= p.tickets;
      if (to !== "cancelled") d[to] += p.tickets;
      if (d.confirmed > CAP) throw new Error(`正取名額不足（剩 ${CAP - c.confirmed} 張）。`);
      const now = serverTimestamp();
      tx.update(cRef, { ...d, seq: c.seq + 1, lastId: "admin", updatedAt: now });
      tx.update(doc(db, "regs", r.id), { status: to, updatedAt: now });
      tx.update(doc(db, "pii", r.id), { status: to, updatedAt: now });
    });
  },
  async recalc() {
    const snap = await getDocs(collection(db, "pii"));
    const list = snap.docs.map((d) => d.data());
    const cRef = doc(db, "meta", "counter");
    await runTransaction(db, async (tx) => {
      const c = await tx.get(cRef);
      tx.set(cRef, {
        confirmed: sumBy(list, "confirmed"), waitlist: sumBy(list, "waitlist"),
        seq: c.exists() ? c.data().seq + 1 : list.length, lastId: "admin", updatedAt: serverTimestamp(),
      });
    });
  },
  async init() {
    await setDoc(doc(db, "meta", "counter"), { confirmed: 0, waitlist: 0, seq: 0, lastId: "admin", updatedAt: serverTimestamp() });
  },
};

const demo = (() => {
  const names = ["王小明", "林品妤", "陳宥廷", "張語彤", "李承恩", "黃詩涵", "吳柏睿", "劉芯妤", "蔡宇翔", "楊子晴",
    "許家豪", "鄭安琪", "謝沛恩", "郭書瑜", "洪睿宸", "邱語晨", "曾宥均", "廖品睿", "賴姿穎", "周承翰",
    "葉芷晴", "蘇冠宇", "江佳穎", "呂彥廷", "何映彤", "簡宥辰", "游心妍", "羅浩宇",
    "施柏宇", "范語安", "高子涵", "潘宥翔", "姚品希", "鍾宇恩", "朱芷萱", "傅承佑"];
  const parents = ["王", "林", "陳", "張", "李", "黃", "吳", "劉", "蔡", "楊", "許", "鄭", "謝", "郭", "洪", "邱", "曾", "廖", "賴", "周", "葉", "蘇", "江", "呂", "何", "簡", "游", "羅",
    "施", "范", "高", "潘", "姚", "鍾", "朱", "傅"];
  let conf = 0, wait = 0;
  const t0 = Date.now() - 86400000 * 2;
  const list = names.map((n, i) => {
    const tickets = i % 5 === 3 ? 1 : 2;
    let status = conf + tickets <= CAP && wait === 0 ? "confirmed" : "waitlist";
    if (i === 6 || i === 15) status = "cancelled";
    if (status === "confirmed") conf += tickets;
    if (status === "waitlist") wait += tickets;
    return {
      id: `demo${i}`, no: i + 1, grade: EVENT.grades[i % 6], studentName: n, tickets,
      parentName: `${parents[i]}${["淑芬", "志明", "雅婷", "建宏", "美玲", "俊傑"][i % 6]}`,
      phone: `09${String(12345678 + i * 1371).slice(0, 8)}`, status,
      createdAt: new Date(t0 + i * 3600000 * 1.7),
    };
  });
  const c = { confirmed: conf, waitlist: wait, seq: list.length };
  let cb = () => {};
  const emit = () => cb([...list.map((r) => ({ ...r }))], { ...c });
  return {
    watch(f) { cb = f; setTimeout(emit, 200); },
    async changeStatus(r, to) {
      const p = list.find((x) => x.id === r.id);
      const d = { confirmed: c.confirmed, waitlist: c.waitlist };
      if (p.status !== "cancelled") d[p.status] -= p.tickets;
      if (to !== "cancelled") d[to] += p.tickets;
      if (d.confirmed > CAP) throw new Error(`正取名額不足（剩 ${CAP - c.confirmed} 張）。`);
      Object.assign(c, d); p.status = to; emit();
    },
    async recalc() { c.confirmed = sumBy(list, "confirmed"); c.waitlist = sumBy(list, "waitlist"); emit(); },
    async init() {},
  };
})();

const api = configured ? real : demo;

/* ============================================================
   登入
   ============================================================ */
let unsubs = [];
if (!configured) {
  $("adminDemoBanner").classList.remove("hide");
  $("dash").classList.remove("hide");
  $("who").innerHTML = `<span>示範帳號</span>`;
  demo.watch((list, c) => { rows = list; counter = c; render(); });
} else {
  const auth = getAuth(app);
  onAuthStateChanged(auth, (user) => {
    unsubs.forEach((u) => u()); unsubs = [];
    if (!user) {
      $("loginView").classList.remove("hide");
      $("dash").classList.add("hide");
      $("who").innerHTML = "";
      return;
    }
    $("who").innerHTML = `<span>${esc(user.email)}</span><button class="btn btn-sm" id="logoutBtn">登出</button>`;
    $("logoutBtn").onclick = () => signOut(auth);
    unsubs.push(onSnapshot(collection(db, "pii"), (s) => {
      $("loginView").classList.add("hide");
      $("dash").classList.remove("hide");
      rows = s.docs.map((d) => ({ id: d.id, ...d.data() }));
      render();
    }, (err) => {
      console.error(err);
      $("loginView").classList.remove("hide");
      $("dash").classList.add("hide");
      showLoginMsg(`「${user.email}」沒有後台權限（${err.code}），請改用授權帳號登入。`);
    }));
    unsubs.push(onSnapshot(doc(db, "meta", "counter"), (s) => {
      counter = s.exists() ? s.data() : null;
      renderInit();
      render();
    }));
  });
  $("loginBtn").onclick = async () => {
    try { await signInWithPopup(auth, new GoogleAuthProvider()); }
    catch (e) { if (e.code !== "auth/popup-closed-by-user") showLoginMsg(`登入失敗：${e.code || e.message}`); }
  };
}
function showLoginMsg(t) { const m = $("loginMsg"); m.className = "msg show err"; m.textContent = t; }

function renderInit() {
  const box = $("initBox");
  if (counter) { box.style.display = "none"; return; }
  box.style.display = "block";
  box.className = "msg show info";
  box.innerHTML = `尚未建立統計計數器，家長端目前無法登記。<button class="btn btn-sm btn-dark" id="initBtn" style="margin-left:10px">立即開放登記</button>`;
  $("initBtn").onclick = async () => {
    try { await api.init(); toast("已開放登記"); }
    catch (e) { console.error(e); alert(`開放失敗：${e.code || ""} ${e.message}\n目前登入帳號：${getAuth(app).currentUser?.email}`); }
  };
}

/* ============================================================
   畫面
   ============================================================ */
$("kCap").textContent = CAP;
$("gradeFilter").insertAdjacentHTML("beforeend", EVENT.grades.map((g) => `<option>${g}</option>`).join(""));

function render() {
  const ok = rows.filter((r) => r.status === "confirmed");
  const wait = rows.filter((r) => r.status === "waitlist");
  const off = rows.filter((r) => r.status === "cancelled");
  const conf = sumBy(rows, "confirmed");

  $("kConfirmed").textContent = conf;
  $("kRemain").textContent = Math.max(0, CAP - conf);
  $("kStudents").textContent = ok.length;
  $("kParents").textContent = ok.reduce((s, r) => s + r.tickets - 1, 0);
  $("kWait").textContent = sumBy(rows, "waitlist");
  $("kWaitP").textContent = wait.length;
  $("kCancel").textContent = off.length;
  $("ringBar").style.strokeDashoffset = 326.7 * (1 - Math.min(conf, CAP) / CAP);
  renderBulbs([$("adminBulbs")], conf);

  if (counter && (counter.confirmed !== conf || counter.waitlist !== sumBy(rows, "waitlist"))) {
    $("recalcBtn").classList.add("btn-danger");
    $("recalcBtn").textContent = "統計不一致，點此校正";
  } else {
    $("recalcBtn").classList.remove("btn-danger");
    $("recalcBtn").textContent = "重新校正統計";
  }

  // 各年級
  const maxG = Math.max(1, ...EVENT.grades.map((g) => sumBy(rows.filter((r) => r.grade === g), "confirmed")));
  $("gradeBars").innerHTML = EVENT.grades.map((g) => {
    const list = rows.filter((r) => r.grade === g);
    const t = sumBy(list, "confirmed");
    const w = sumBy(list, "waitlist");
    return `<div class="bar-row"><span>${g}</span><div class="bar-track"><div class="bar-fill" style="width:${(t / maxG) * 100}%"></div></div>
      <span class="v"><b>${t}</b> 張${w ? ` · 候${w}` : ""}</span></div>`;
  }).join("");

  $("cAll").textContent = rows.length; $("cOk").textContent = ok.length;
  $("cWait").textContent = wait.length; $("cOff").textContent = off.length;
  $("autoPromote").disabled = !wait.length;

  // 名單
  const q = $("search").value.trim();
  const g = $("gradeFilter").value;
  const list = rows
    .filter((r) => filter === "all" || r.status === filter)
    .filter((r) => !g || r.grade === g)
    .filter((r) => !q || `${r.studentName}${r.parentName}${r.phone}`.includes(q))
    .sort(byOrder);
  const room = CAP - conf;
  $("rows").innerHTML = list.map((r) => {
    const st = STATUS[r.status];
    let acts = "";
    if (r.status === "waitlist") acts += `<button class="btn btn-sm btn-primary-sm" data-a="confirmed" data-id="${r.id}" ${r.tickets > room ? "disabled title='正取名額不足'" : ""}>遞補正取</button>`;
    if (r.status !== "cancelled") acts += `<button class="btn btn-sm btn-danger" data-a="cancelled" data-id="${r.id}">取消</button>`;
    else acts += `<button class="btn btn-sm btn-ghost" data-a="restore" data-id="${r.id}">恢復</button>`;
    return `<tr class="${r.status === "cancelled" ? "is-off" : ""}">
      <td class="seq">${String(r.no ?? "").padStart(3, "0")}</td>
      <td>${esc(r.grade)}</td>
      <td class="name">${esc(r.studentName)}</td>
      <td><span class="tk">${"<i></i>".repeat(r.tickets)}</span> ${r.tickets}</td>
      <td>${esc(r.parentName)}</td>
      <td>${esc(r.phone)}</td>
      <td><span class="pill ${st.cls}">${st.label}</span></td>
      <td class="muted">${fmtTime(r.createdAt)}</td>
      <td><div class="acts">${acts}</div></td></tr>`;
  }).join("");
  $("empty").classList.toggle("hide", list.length > 0);
}

$("seg").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  filter = b.dataset.f;
  document.querySelectorAll("#seg button").forEach((x) => x.classList.toggle("on", x === b));
  render();
});
$("search").addEventListener("input", render);
$("gradeFilter").addEventListener("change", render);

/* ============================================================
   操作
   ============================================================ */
$("rows").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-a]"); if (!b) return;
  const r = rows.find((x) => x.id === b.dataset.id);
  let to = b.dataset.a;
  if (to === "restore") {
    const conf = sumBy(rows, "confirmed");
    to = !rows.some((x) => x.status === "waitlist") && conf + r.tickets <= CAP ? "confirmed" : "waitlist";
  }
  const verb = { confirmed: "遞補為正取", waitlist: "恢復為候補", cancelled: "取消登記" }[to];
  if (!confirm(`確定將「${r.grade} ${r.studentName}」（${r.tickets} 張）${verb}？`)) return;
  b.disabled = true;
  try { await api.changeStatus(r, to); toast(`已${verb}：${r.studentName}`); }
  catch (err) { console.error(err); toast(err.message || "操作失敗"); b.disabled = false; }
});

$("autoPromote").onclick = async () => {
  const queue = rows.filter((r) => r.status === "waitlist").sort(byOrder);
  let room = CAP - sumBy(rows, "confirmed");
  const pick = [];
  for (const r of queue) { if (r.tickets > room) break; pick.push(r); room -= r.tickets; }
  if (!pick.length) return toast(`正取剩 ${CAP - sumBy(rows, "confirmed")} 張，不足以遞補下一位候補（${queue[0].tickets} 張）`);
  if (!confirm(`將依登記順序遞補 ${pick.length} 位：\n${pick.map((r) => `${r.grade} ${r.studentName}（${r.tickets} 張）`).join("\n")}`)) return;
  try {
    for (const r of pick) await api.changeStatus(r, "confirmed");
    toast(`已遞補 ${pick.length} 位`);
  } catch (err) { console.error(err); toast(err.message || "遞補中斷"); }
};

$("recalcBtn").onclick = async () => {
  if (!confirm("依目前名單重新計算正取／候補票數？")) return;
  try { await api.recalc(); toast("統計已校正"); } catch (err) { console.error(err); toast("校正失敗"); }
};

$("csvBtn").onclick = () => {
  const head = ["登記序號", "年級", "學生姓名", "張數", "家長姓名", "家長手機", "狀態", "登記時間"];
  const lines = [...rows].sort(byOrder).map((r) => [
    r.no, r.grade, r.studentName, r.tickets, r.parentName, `="${r.phone}"`, STATUS[r.status].label, fmtTime(r.createdAt),
  ]);
  const csv = [head, ...lines].map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  a.download = `超人再起_取票名單_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
};

$("printBtn").onclick = () => {
  const list = rows.filter((r) => r.status === "confirmed")
    .sort((a, b) => EVENT.grades.indexOf(a.grade) - EVENT.grades.indexOf(b.grade) || a.studentName.localeCompare(b.studentName, "zh-Hant"));
  const total = sumBy(list, "confirmed");
  $("printSheet").innerHTML = `
    <div class="ps-head"><h1>公益紀錄片《超人再起》領票簽收單</h1>
    <p>115 年 12 月 13 日（日）16:00 · 斗六環球中華影城　｜　正取 ${list.length} 戶，共 ${total} 張</p></div>
    <table class="ps-tbl"><thead><tr><th>#</th><th>年級</th><th>學生</th><th>家長</th><th>張數</th><th>領票簽名</th></tr></thead>
    <tbody>${list.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.grade)}</td><td>${esc(r.studentName)}</td><td>${esc(r.parentName)}</td><td style="text-align:center">${r.tickets}</td><td class="sign"></td></tr>`).join("")}</tbody></table>
    <div class="ps-sum">列印時間：${new Date().toLocaleString("zh-TW")}</div>`;
  window.print();
};

/* ============================================================
   系統檢測：以「未登入的家長身分」在正式系統跑完整流程
   ============================================================ */
$("testClose").onclick = () => $("testDialog").close();
$("selfTestBtn").onclick = async () => {
  const list = $("testList"), sum = $("testSummary");
  list.innerHTML = ""; sum.textContent = "檢測中…"; sum.className = "";
  $("testClose").disabled = true;
  $("testDialog").showModal();
  let fails = 0;
  const step = (label) => {
    const li = document.createElement("li");
    li.className = "run";
    li.innerHTML = `<span class="ic"></span><div>${esc(label)}<small></small></div>`;
    list.appendChild(li);
    const end = (cls, icon, note) => { li.className = cls; li.querySelector(".ic").textContent = icon; li.querySelector("small").textContent = note || ""; };
    return {
      ok: (n) => end("ok", "✓", n),
      fail: (n) => { fails++; end("fail", "✕", n); },
      skip: (n) => end("skip", "–", n),
    };
  };
  const expectBlocked = async (fn) => {
    try { await fn(); return false; } catch (e) { return e instanceof AppError || e.code === "permission-denied"; }
  };

  if (!configured) {
    step("預覽模式").skip("尚未設定 Firebase，無法對正式系統檢測");
    sum.textContent = ""; $("testClose").disabled = false; return;
  }

  // 第二個 Firebase 實例：不登入 → 權限與一般家長完全相同
  const probeApp = getApps().find((a) => a.name === "probe") || initializeApp(firebaseConfig, "probe");
  const probeDb = getFirestore(probeApp);
  const fam = makeFamilyApi(probeDb);
  const stamp = String(Date.now()).slice(-6);
  const t = { grade: "系統檢測", studentName: `測試${stamp}`, tickets: 1, parentName: "系統檢測", phone: `0900${stamp}` };
  const p4 = t.phone.slice(-4);
  const tid = await regId(t.grade, t.studentName);
  let registered = false;

  try {
    // 1. 公開讀取統計
    let s = step("家長端讀取剩餘名額");
    const c0 = await getDoc(doc(probeDb, "meta", "counter"));
    if (!c0.exists()) { s.fail("尚未開放登記：請先按上方「立即開放登記」"); throw "stop"; }
    const before = c0.data();
    s.ok(`正取 ${before.confirmed} 張、候補 ${before.waitlist} 張`);

    // 2. 登記
    s = step("家長登記（1 張）");
    if (Date.now() >= new Date(EVENT.regDeadline)) {
      const blocked = await expectBlocked(() => fam.register(t));
      blocked ? s.ok("已過報名截止時間，系統正確拒收登記") : s.fail("已過截止時間卻仍可登記！");
      registered = !blocked;
      throw "stop";
    }
    try { const r = await fam.register(t); registered = true; s.ok(`登記成功，狀態：${STATUS[r.status].label}`); }
    catch (e) { s.fail(e.message || e.code); throw "stop"; }

    // 3. 重複登記
    s = step("同一學生重複登記會被擋下");
    (await expectBlocked(() => fam.register(t))) ? s.ok("已擋下") : s.fail("竟然可以重複登記！");

    // 4. 查詢
    s = step("家長查詢登記狀態");
    const lk = await fam.lookup(t.grade, t.studentName);
    lk && lk.status !== "cancelled" ? s.ok(`查得：${STATUS[lk.status].label} ${lk.tickets} 張`) : s.fail("查不到剛登記的資料");

    // 5. 個資保護
    s = step("一般人讀不到家長個資");
    (await expectBlocked(() => getDoc(doc(probeDb, "pii", tid)))) ? s.ok("姓名與手機受保護") : s.fail("個資外洩！請檢查安全規則");

    // 6. 錯誤末四碼
    s = step("用錯誤手機末四碼取消會被擋下");
    (await expectBlocked(() => fam.cancel(t.grade, t.studentName, p4 === "0000" ? "1111" : "0000"))) ? s.ok("已擋下") : s.fail("錯誤末四碼竟可取消！");

    // 7. 正確取消
    s = step("用正確手機末四碼取消");
    try { await fam.cancel(t.grade, t.studentName, p4); s.ok("取消成功，名額已釋出"); }
    catch (e) { s.fail(e.message || e.code); }

    // 8. 統計還原
    s = step("剩餘名額統計正確還原");
    const after = (await getDoc(doc(probeDb, "meta", "counter"))).data();
    after.confirmed === before.confirmed && after.waitlist === before.waitlist
      ? s.ok("與檢測前相同")
      : s.skip(`檢測前 ${before.confirmed}/${before.waitlist}，檢測後 ${after.confirmed}/${after.waitlist}（期間可能有家長登記，請按「重新校正統計」確認）`);
  } catch (e) {
    if (e !== "stop") { console.error(e); step("檢測中斷").fail(e.message || String(e)); }
  }

  // 9. 清除測試資料（管理者權限）
  if (registered) {
    const s = step("刪除測試資料");
    try {
      await deleteDoc(doc(db, "pii", tid));
      await deleteDoc(doc(db, "regs", tid));
      const p = rows.find((r) => r.id === tid);
      if (p && p.status !== "cancelled") await api.recalc();   // 萬一沒取消成功，重算統計
      s.ok("名單中不會留下檢測紀錄");
    } catch (e) { s.fail(e.message || e.code); }
  }

  sum.textContent = fails ? `有 ${fails} 項未通過，請截圖給系統管理者` : "全部通過，系統運作正常 ✓";
  sum.className = fails ? "fail" : "ok";
  $("testClose").disabled = false;
};
