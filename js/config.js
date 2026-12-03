// ============================================================
//  設定檔：部署前請把 firebaseConfig 換成您自己的專案設定
//  （Firebase 主控台 → 專案設定 → 一般 → 您的應用程式 → SDK 設定）
// ============================================================
export const firebaseConfig = {
  apiKey: "AIzaSyCCm7Q6Rll63QOwQ45qNuHQgvcTj5QwUYA",
  authDomain: "superman-rises-hnes.firebaseapp.com",
  projectId: "superman-rises-hnes",
  storageBucket: "superman-rises-hnes.firebasestorage.app",
  messagingSenderId: "988511813007",
  appId: "1:988511813007:web:80cacebc5b40211add1ffa",
};

// 活動參數（名額、截止時間若修改，firestore.rules 也要一起改）
export const EVENT = {
  title: "超人再起",
  capacity: 60,                                   // 總票數
  maxPerStudent: 2,                               // 每位學生至多 2 張
  regDeadline: "2026-12-05T16:00:00+08:00",       // 報名截止 115/12/05 16:00
  cancelDeadline: "2026-12-13T00:00:00+08:00",    // 家長自行取消截止
  grades: ["一年級", "二年級", "三年級", "四年級", "五年級", "六年級"],
};
