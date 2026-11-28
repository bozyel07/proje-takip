// Project Tracking / Proje Takip — main app
import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, createUserWithEmailAndPassword,
  sendPasswordResetEmail, initializeAuth, inMemoryPersistence,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  initializeFirestore, getFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, onSnapshot, addDoc, setDoc, updateDoc, deleteDoc, getDoc, getDocs, query, where,
  writeBatch, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { DICT, CATEGORIES } from "./i18n.js";

const APP_VERSION = "1.0.0";
const $ = (s) => document.querySelector(s);

/* ---------------- language ---------------- */
let LANG = localStorage.getItem("pt_lang") || ((navigator.language || "").toLowerCase().startsWith("tr") ? "tr" : "en");
const t = (k) => (DICT[LANG] && DICT[LANG][k]) || DICT.en[k] || k;
function setLang(l) { LANG = l; localStorage.setItem("pt_lang", l); document.documentElement.lang = l; $("#brandName").textContent = t("appName"); document.title = t("appName"); }
setLang(LANG);

/* ---------------- helpers ---------------- */
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => new Intl.NumberFormat(LANG === "tr" ? "tr-TR" : "en-US", { style: "currency", currency: "TRY", maximumFractionDigits: 2 }).format(Number(n) || 0);
const pad = (n) => String(n).padStart(2, "0");
const toStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => toStr(new Date());
const parseD = (s) => { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const fmtD = (s) => { if (!s) return ""; const [y, m, d] = s.split("-"); return `${d}.${m}.${y}`; };
const addDays = (s, n) => { const d = parseD(s); d.setDate(d.getDate() + n); return toStr(d); };
function addMonths(s, n) {
  const [y, m, d] = s.split("-").map(Number);
  const target = new Date(y, m - 1 + n, 1);
  const dim = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(d, dim));
  return toStr(target);
}
function weekendToMonday(s) { const d = parseD(s); const w = d.getDay(); if (w === 6) d.setDate(d.getDate() + 2); if (w === 0) d.setDate(d.getDate() + 1); return toStr(d); }
function parseAmount(v) {
  let s = String(v || "").replace(/[^\d.,-]/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");          // 1.250,50 → 1250.50
  else if ((s.match(/\./g) || []).length > 1 || /^\d{1,3}\.\d{3}$/.test(s)) s = s.replace(/\./g, ""); // 1.000.000 / 25.000 → thousands
  const n = parseFloat(s); return isNaN(n) ? 0 : Math.round(n * 100) / 100;
}
const monthName = (ym) => { const [y, m] = ym.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleDateString(LANG === "tr" ? "tr-TR" : "en-US", { month: "long", year: "numeric" }); };
const monthShort = (ym) => { const [y, m] = ym.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleDateString(LANG === "tr" ? "tr-TR" : "en-US", { month: "short" }); };
const sum = (arr, f = (x) => x.amount) => arr.reduce((a, x) => a + (Number(f(x)) || 0), 0);
let toastTimer;
function toast(msg) { const el = $("#toast"); el.textContent = msg; el.classList.remove("hidden"); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add("hidden"), 2200); }

/* ---------------- firebase ---------------- */
const configured = !String(firebaseConfig.apiKey).startsWith("PASTE");
let app, auth, db;
if (configured) {
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  try { db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); }
  catch (e) { db = getFirestore(app); }
}

/* ---------------- state ---------------- */
const S = {
  user: null, profile: null, org: null, projects: new Map(), txs: new Map(), payments: new Map(), users: new Map(),
  period: "all", payType: "all", payStatus: "unpaid", q: "", projStatus: "active", txKind: "all", locked: false,
};
let unsubs = [], profileUnsub = null, subKey = "";
const isAdmin = () => S.profile?.role === "admin";
const myProjectIds = () => (isAdmin() ? [...S.projects.keys()] : (S.profile?.projects || []));
const canEdit = (pid) => isAdmin() || (S.profile?.role === "user" && (S.profile.projects || []).includes(pid));
const C = (name) => collection(db, "orgs", S.profile.orgId, name);
const D = (name, id) => doc(db, "orgs", S.profile.orgId, name, id);
const txList = () => [...S.txs.values()];
const payList = () => [...S.payments.values()];

function stopData() { unsubs.forEach((u) => u()); unsubs = []; S.projects.clear(); S.txs.clear(); S.payments.clear(); S.users.clear(); subKey = ""; }
function startData() {
  const key = `${S.profile.orgId}|${S.profile.role}|${(S.profile.projects || []).join(",")}`;
  if (key === subKey) return;
  stopData(); subKey = key;
  const err = (e) => console.warn("listener error", e);
  unsubs.push(onSnapshot(doc(db, "orgs", S.profile.orgId), (d) => { S.org = d.exists() ? d.data() : null; schedule(); }, err));
  if (isAdmin()) {
    unsubs.push(onSnapshot(C("projects"), (snap) => { S.projects.clear(); snap.forEach((d) => S.projects.set(d.id, { id: d.id, ...d.data() })); schedule(); }, err));
    unsubs.push(onSnapshot(C("transactions"), (snap) => { S.txs.clear(); snap.forEach((d) => S.txs.set(d.id, { id: d.id, ...d.data() })); schedule(); }, err));
    unsubs.push(onSnapshot(C("payments"), (snap) => { S.payments.clear(); snap.forEach((d) => S.payments.set(d.id, { id: d.id, ...d.data() })); schedule(); }, err));
    unsubs.push(onSnapshot(query(collection(db, "users"), where("orgId", "==", S.profile.orgId)), (snap) => { S.users.clear(); snap.forEach((d) => S.users.set(d.id, { id: d.id, ...d.data() })); schedule(); }, err));
  } else {
    for (const pid of S.profile.projects || []) {
      unsubs.push(onSnapshot(D("projects", pid), (d) => { if (d.exists()) S.projects.set(d.id, { id: d.id, ...d.data() }); else S.projects.delete(pid); schedule(); }, err));
      unsubs.push(onSnapshot(query(C("transactions"), where("projectId", "==", pid)), (snap) => {
        for (const [id, x] of S.txs) if (x.projectId === pid) S.txs.delete(id);
        snap.forEach((d) => S.txs.set(d.id, { id: d.id, ...d.data() })); schedule();
      }, err));
    }
  }
}

/* ---------------- rendering core ---------------- */
let raf = 0;
function schedule() { cancelAnimationFrame(raf); raf = requestAnimationFrame(render); }
function render() {
  if (!S.user || !S.profile || !S.profile.active) return;
  const active = document.activeElement; const fid = active && active.id; const sel = fid && active.selectionStart;
  const route = (location.hash.replace(/^#\/?/, "") || "dashboard").split("/");
  renderNav(route[0]);
  $("#whoami").innerHTML = `<b>${esc(S.org?.name || "")}</b><br>${esc(S.profile.name || S.user.email)} · ${t(S.profile.role)}`;
  let html;
  switch (route[0]) {
    case "payments": html = isAdmin() ? viewPayments() : noAccess(); break;
    case "projects": html = viewProjects(); break;
    case "project": html = viewProject(route[1]); break;
    case "users": html = isAdmin() ? viewUsers() : noAccess(); break;
    case "settings": html = viewSettings(); break;
    default: html = viewDashboard();
  }
  $("#view").innerHTML = html;
  if (fid) { const el = document.getElementById(fid); if (el) { el.focus(); try { if (sel != null) el.setSelectionRange(sel, sel); } catch (e) {} } }
}
const noAccess = () => `<div class="card center">${t("noAccess")}</div>`;
function renderNav(cur) {
  const tabs = [["dashboard", "📊", t("dashboard")]];
  if (isAdmin()) tabs.push(["payments", "💳", t("payments")]);
  tabs.push(["projects", "🏗️", t("projects")]);
  if (isAdmin()) tabs.push(["users", "👥", t("users")]);
  tabs.push(["settings", "⚙️", t("settings")]);
  const on = cur === "project" ? "projects" : cur;
  $("#tabbar").innerHTML = tabs.map(([r, ic, l]) => `<a href="#/${r}" class="${on === r ? "on" : ""}"><span class="ic">${ic}</span>${esc(l)}</a>`).join("");
}
window.addEventListener("hashchange", () => { S.q = ""; render(); window.scrollTo(0, 0); });

/* ---------------- period ---------------- */
function inPeriod(dateStr) {
  if (!dateStr) return false;
  const now = new Date();
  if (S.period === "month") return dateStr.slice(0, 7) === toStr(now).slice(0, 7);
  if (S.period === "year") return dateStr.slice(0, 4) === String(now.getFullYear());
  if (S.period === "12m") return dateStr >= addMonths(today(), -12);
  return true;
}
const periodChips = () => `<div class="chips">${[["all", t("allTime")], ["month", t("thisMonth")], ["year", t("thisYear")], ["12m", t("last12")]].map(([k, l]) => `<button class="chip ${S.period === k ? "on" : ""}" data-act="period" data-v="${k}">${l}</button>`).join("")}</div>`;

/* ---------------- dashboard ---------------- */
const TYPE_COLORS = { check: "#2b6cb0", tax: "#b7791f", loan: "#805ad5", borrowed: "#c05621" };
const TYPES = ["check", "tax", "loan", "borrowed"];
const typePlural = { check: "checks", tax: "taxes", loan: "loans", borrowed: "borrowedPl" };

function projectTotals(pid) {
  const list = txList().filter((x) => x.projectId === pid && inPeriod(x.date));
  const inc = sum(list.filter((x) => x.kind === "income")), exp = sum(list.filter((x) => x.kind === "expense"));
  return { inc, exp, bal: inc - exp, count: list.length };
}
function projectCard(p) {
  const tt = projectTotals(p.id);
  const loc = [p.pafta && `${t("pafta")} ${p.pafta}`, p.ada && `${t("ada")} ${p.ada}`, p.parsel && `${t("parsel")} ${p.parsel}`].filter(Boolean).join(" · ");
  return `<div class="card pcard" data-act="go" data-v="#/project/${p.id}">
    <div style="display:flex;justify-content:space-between;gap:8px"><div><div class="pname">${esc(p.name)}</div><div class="ptype">${esc(p.type || "")}${loc ? " · " + esc(loc) : ""}</div></div>
    <span class="badge ${p.status === "completed" ? "green" : ""}">${t(p.status === "completed" ? "completed" : "active")}</span></div>
    <div class="nums"><div><span class="muted">${t("income")}</span><b class="pos">${money(tt.inc)}</b></div><div><span class="muted">${t("expense")}</span><b class="neg">${money(tt.exp)}</b></div><div><span class="muted">${t("balance")}</span><b class="${tt.bal >= 0 ? "pos" : "neg"}">${money(tt.bal)}</b></div></div>
  </div>`;
}
function txItem(x, showProject = true) {
  const p = S.projects.get(x.projectId);
  const editable = canEdit(x.projectId);
  return `<div class="item"><span class="dot" style="background:${x.kind === "income" ? "var(--green)" : "var(--red)"}"></span>
    <div class="main"><div class="t1">${esc(x.category || t(x.kind))}${x.description ? " — " + esc(x.description) : ""}</div>
    <div class="t2">${fmtD(x.date)}${showProject && p ? " · " + esc(p.name) : ""}${x.notes ? " · " + esc(x.notes) : ""}</div>${chequeLine(x)}</div>
    <div class="amt ${x.kind === "income" ? "pos" : "neg"}">${x.kind === "income" ? "+" : "−"}${money(x.amount)}</div>
    ${editable ? `<div class="acts row"><button class="btn-sm" data-act="editTx" data-id="${x.id}">${t("edit")}</button><button class="btn-sm btn-danger" data-act="delTx" data-id="${x.id}">🗑</button></div>` : ""}</div>`;
}
function chequeLine(x) {
  if (x.payMethod !== "check" || !x.check) return "";
  const pay = x.paymentId && S.payments.get(x.paymentId);
  return `<div class="t2"><span class="badge" style="background:#e3edf9">🧾 ${t("check")}${x.check.checkNo ? " #" + esc(x.check.checkNo) : ""}</span> ${x.check.party ? esc(x.check.party) + " · " : ""}${t("dueDate")}: <b>${fmtD(pay ? pay.dueDate : x.check.dueDate)}</b> ${pay ? payStatusBadge(pay) : ""}</div>`;
}
function payStatusBadge(p) {
  if (p.paid) return `<span class="badge green">${t("paid")}${p.paidDate ? " " + fmtD(p.paidDate) : ""}</span>`;
  const td = today();
  if (p.dueDate < td) return `<span class="badge red">${t("overdue")}</span>`;
  if (p.dueDate <= addDays(td, 7)) return `<span class="badge amber">${t("dueSoon")}</span>`;
  return `<span class="badge">${t("unpaid")}</span>`;
}
function payItem(p, compact = false) {
  const inst = p.installmentTotal > 1 ? ` · ${t("installment")} ${p.installmentNo}/${p.installmentTotal}` : "";
  return `<div class="item"><span class="dot" style="background:${TYPE_COLORS[p.type]}"></span>
    <div class="main"><div class="t1">${esc(p.title)}</div>
    <div class="t2">${t(p.type)}${p.party ? " · " + esc(p.party) : ""}${p.checkNo ? " · #" + esc(p.checkNo) : ""}${inst}${p.projectId && S.projects.get(p.projectId) ? ` · <a href="#/project/${p.projectId}">🏗️ ${esc(S.projects.get(p.projectId).name)}</a>` : ""}</div>
    <div class="t2">${t("dueDate")}: <b>${fmtD(p.dueDate)}</b> ${payStatusBadge(p)} ${p.delayed ? `<span class="badge amber">${t("delayed")} (${t("originalDue")}: ${fmtD(p.originalDue)})</span>` : ""}</div>
    ${!compact && p.notes ? `<div class="t2">${esc(p.notes)}</div>` : ""}</div>
    <div class="amt">${money(p.amount)}</div><div class="acts row">
      ${p.paid ? `<button class="btn-sm" data-act="unpay" data-id="${p.id}">${t("undoPaid")}</button>` : `<button class="btn-sm btn-green" data-act="pay" data-id="${p.id}">✓ ${t("payNow")}</button>`}
      ${!compact ? `${!p.paid ? `<button class="btn-sm" data-act="delayPay" data-id="${p.id}">⏱ ${t("delay")}</button>` : ""}<button class="btn-sm" data-act="editPay" data-id="${p.id}">${t("edit")}</button><button class="btn-sm btn-danger" data-act="delPay" data-id="${p.id}">🗑</button>` : ""}
    </div></div>`;
}

function viewDashboard() {
  const pids = myProjectIds();
  const txs = txList().filter((x) => pids.includes(x.projectId) && inPeriod(x.date));
  const inc = sum(txs.filter((x) => x.kind === "income"));
  const projExp = sum(txs.filter((x) => x.kind === "expense"));
  const projects = pids.map((id) => S.projects.get(id)).filter(Boolean).sort((a, b) => (a.status === "completed") - (b.status === "completed") || a.name.localeCompare(b.name));
  const recentInc = txs.filter((x) => x.kind === "income").sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8);
  const recentExp = txs.filter((x) => x.kind === "expense").sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8);

  if (!isAdmin()) {
    return `<h2>${t("myProjects")}</h2>${periodChips()}
      <div class="grid">
        <div class="card stat inc"><div class="label">${t("totalIncome")}</div><div class="value">${money(inc)}</div></div>
        <div class="card stat exp"><div class="label">${t("totalExpense")}</div><div class="value">${money(projExp)}</div></div>
        <div class="card stat"><div class="label">${t("balance")}</div><div class="value ${inc - projExp >= 0 ? "pos" : "neg"}">${money(inc - projExp)}</div></div>
      </div>
      ${projects.length ? `<div class="grid2">${projects.map(projectCard).join("")}</div>` : `<div class="card center muted">${t("noProjects")}</div>`}
      <div class="grid2"><div class="card"><h3>${t("recentIncome")}</h3><div class="list">${recentInc.map((x) => txItem(x)).join("") || `<div class="muted">${t("none")}</div>`}</div></div>
      <div class="card"><h3>${t("recentExpense")}</h3><div class="list">${recentExp.map((x) => txItem(x)).join("") || `<div class="muted">${t("none")}</div>`}</div></div></div>`;
  }

  const pays = payList();
  const td = today();
  const paidInPeriod = pays.filter((p) => p.paid && !p.txId && inPeriod(p.paidDate));
  const paidSum = sum(paidInPeriod);
  const totalExp = projExp + paidSum;
  const unpaid = pays.filter((p) => !p.paid);
  const overdue = unpaid.filter((p) => p.dueDate < td);
  const upcoming = unpaid.filter((p) => p.dueDate <= addDays(td, 30)).sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 12);

  // last 6 months bars
  const months = []; for (let i = 5; i >= 0; i--) months.push(addMonths(td.slice(0, 7) + "-01", -i).slice(0, 7));
  const allTx = txList();
  const mdata = months.map((m) => ({
    m, i: sum(allTx.filter((x) => x.kind === "income" && x.date?.startsWith(m))),
    e: sum(allTx.filter((x) => x.kind === "expense" && x.date?.startsWith(m))) + sum(pays.filter((p) => p.paid && !p.txId && p.paidDate?.startsWith(m))),
  }));
  const max = Math.max(1, ...mdata.map((d) => Math.max(d.i, d.e)));

  const typeRows = TYPES.map((ty) => {
    const all = pays.filter((p) => p.type === ty), un = all.filter((p) => !p.paid);
    const next = un.sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
    return `<div class="item" data-act="go" data-v="#/payments" data-type="${ty}" style="cursor:pointer"><span class="dot" style="background:${TYPE_COLORS[ty]}"></span>
      <div class="main"><div class="t1">${t(typePlural[ty])}</div><div class="t2">${un.length} ${t("unpaid").toLowerCase()}${next ? ` · ${t("dueDate")} ${fmtD(next.dueDate)}` : ""}</div></div>
      <div class="amt">${money(sum(un))}<div class="t2 pos" style="font-weight:400">${t("paid")}: ${money(sum(all.filter((p) => p.paid)))}</div></div></div>`;
  }).join("");

  return `<h2>${t("dashboard")}</h2>${periodChips()}
    <div class="grid">
      <div class="card stat inc"><div class="label">${t("totalIncome")}</div><div class="value">${money(inc)}</div></div>
      <div class="card stat exp"><div class="label">${t("totalExpense")}</div><div class="value">${money(totalExp)}</div><div class="sub">${t("projectExpenses")}: ${money(projExp)}<br>${t("paidPayments")}: ${money(paidSum)}</div></div>
      <div class="card stat"><div class="label">${t("netBalance")}</div><div class="value ${inc - totalExp >= 0 ? "pos" : "neg"}">${money(inc - totalExp)}</div></div>
      <div class="card stat warn"><div class="label">${t("outstanding")}</div><div class="value">${money(sum(unpaid))}</div><div class="sub">${unpaid.length} · ${t("overdue")}: <b class="neg">${overdue.length} (${money(sum(overdue))})</b></div></div>
    </div>
    <div class="grid2">
      <div class="card"><div class="section-title"><h3>${t("upcoming30")}</h3><a href="#/payments">${t("payments")} →</a></div><div class="list">${upcoming.map((p) => payItem(p, true)).join("") || `<div class="muted">${t("none")}</div>`}</div></div>
      <div class="card"><h3>${t("paymentsByType")}</h3><div class="list">${typeRows}</div>
        <h3 style="margin-top:18px">${t("monthly")}</h3>
        <div class="bars">${mdata.map((d) => `<div class="m"><div class="pair"><div class="b i" style="height:${(d.i / max) * 100}%" title="${money(d.i)}"></div><div class="b e" style="height:${(d.e / max) * 100}%" title="${money(d.e)}"></div></div><div class="lbl">${monthShort(d.m)}</div></div>`).join("")}</div>
        <div class="legend"><span style="--c:var(--green)">${t("income")}</span><span style="--c:var(--red)">${t("expense")}</span></div>
      </div>
    </div>
    <div class="section-title"><h3>${t("projectSummary")}</h3><a href="#/projects">${t("projects")} →</a></div>
    ${projects.length ? `<div class="grid2">${projects.map(projectCard).join("")}</div>` : `<div class="card center muted">${t("noProjects")}</div>`}
    <div class="grid2"><div class="card"><h3>${t("recentIncome")}</h3><div class="list">${recentInc.map((x) => txItem(x)).join("") || `<div class="muted">${t("none")}</div>`}</div></div>
    <div class="card"><h3>${t("recentExpense")}</h3><div class="list">${recentExp.map((x) => txItem(x)).join("") || `<div class="muted">${t("none")}</div>`}</div></div></div>`;
}

/* ---------------- payments ---------------- */
function viewPayments() {
  const all = payList();
  const q = S.q.toLowerCase();
  let list = all.filter((p) => (S.payType === "all" || p.type === S.payType)
    && (S.payStatus === "all" || (S.payStatus === "paid" ? p.paid : !p.paid))
    && (!q || `${p.title} ${p.party} ${p.checkNo} ${p.notes}`.toLowerCase().includes(q)));
  list.sort((a, b) => (S.payStatus === "paid" ? b.dueDate.localeCompare(a.dueDate) : a.dueDate.localeCompare(b.dueDate)));
  const groups = new Map();
  for (const p of list) { const k = p.dueDate.slice(0, 7); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
  const unpaid = all.filter((p) => !p.paid);
  return `<h2>${t("payments")}</h2>
    <div class="grid">${TYPES.map((ty) => `<div class="card stat" data-act="payType" data-v="${ty}" style="cursor:pointer;border-left:4px solid ${TYPE_COLORS[ty]}"><div class="label">${t(typePlural[ty])}</div><div class="value">${money(sum(unpaid.filter((p) => p.type === ty)))}</div><div class="sub">${t("remaining")} · ${unpaid.filter((p) => p.type === ty).length}</div></div>`).join("")}</div>
    <div class="chips">${["all", ...TYPES].map((ty) => `<button class="chip ${S.payType === ty ? "on" : ""}" data-act="payType" data-v="${ty}">${ty === "all" ? t("all") : t(typePlural[ty])}</button>`).join("")}</div>
    <div class="toolbar"><input id="q" class="grow" placeholder="${t("search")}" value="${esc(S.q)}" data-input="q">
      <select data-change="payStatus" style="width:auto">${["unpaid", "paid", "all"].map((s) => `<option value="${s}" ${S.payStatus === s ? "selected" : ""}>${t(s)}</option>`).join("")}</select>
      <button class="btn-primary" data-act="newPay">+ ${t("newPayment")}</button></div>
    ${groups.size ? [...groups].map(([m, arr]) => `<div class="card" style="margin-bottom:12px"><div class="section-title"><h3>${monthName(m)}</h3><b>${money(sum(arr))}</b></div><div class="list">${arr.map((p) => payItem(p)).join("")}</div></div>`).join("") : `<div class="card center muted">${t("none")}</div>`}`;
}

function paymentForm(p) {
  const isNew = !p;
  p = p || { type: S.payType !== "all" ? S.payType : "check", dueDate: today(), installmentTotal: 1 };
  openModal(isNew ? t("newPayment") : t("edit"), `
    <form id="f">
      <label>${t("paymentType")} *</label><select name="type">${TYPES.map((ty) => `<option value="${ty}" ${p.type === ty ? "selected" : ""}>${t(ty)}</option>`).join("")}</select>
      <label>${t("titleField")} *</label><input name="title" value="${esc(p.title || "")}" required>
      <div class="row2"><div><label>${t("party")}</label><input name="party" value="${esc(p.party || "")}"></div>
      <div id="checkNoBox"><label>${t("checkNo")}</label><input name="checkNo" value="${esc(p.checkNo || "")}"></div></div>
      <div class="row2"><div><label>${t("amount")} (₺) *</label><input name="amount" inputmode="decimal" value="${p.amount ?? ""}" required></div>
      <div><label>${isNew ? t("firstDueDate") : t("dueDate")} *</label><input type="date" name="dueDate" value="${p.dueDate}" required></div></div>
      ${isNew ? `<div id="instBox"><label>${t("installments")}</label><input type="number" name="count" min="1" max="360" value="1"></div>` : ""}
      ${p.txId ? `<div class="muted" style="font-size:13px;margin-top:8px">🏗️ ${t("linkedToProject")}: <b>${esc(S.projects.get(p.projectId)?.name || "")}</b></div>` : ""}
      <label class="check"><input type="checkbox" name="weekend" ${isNew ? "checked" : ""}> ${t("weekendMonday")}</label>
      ${!isNew ? `<div class="row2"><label class="check"><input type="checkbox" name="paid" ${p.paid ? "checked" : ""}> ${t("paid")}</label><div><label>${t("paidOn")}</label><input type="date" name="paidDate" value="${p.paidDate || ""}"></div></div>` : ""}
      <label>${t("notes")}</label><textarea name="notes" rows="2">${esc(p.notes || "")}</textarea>
      <div class="err" id="ferr"></div>
      <div class="form-actions"><button type="button" data-act="closeModal">${t("cancel")}</button><button class="btn-primary">${t("save")}</button></div>
    </form>`);
  const f = $("#f");
  if (p.txId) f.type.disabled = true;
  const toggle = () => { const chk = f.type.value === "check"; $("#checkNoBox").style.visibility = chk ? "visible" : "hidden"; if ($("#instBox")) $("#instBox").style.display = chk ? "none" : "block"; };
  f.type.onchange = toggle; toggle();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const amount = parseAmount(f.amount.value);
    if (!f.title.value.trim() || !amount || !f.dueDate.value) { $("#ferr").textContent = t("required"); return; }
    const base = { type: f.type.value, title: f.title.value.trim(), party: f.party.value.trim(), checkNo: f.type.value === "check" ? f.checkNo.value.trim() : "", amount, notes: f.notes.value.trim() };
    try {
      if (isNew) {
        const count = base.type === "check" ? 1 : Math.max(1, Math.min(360, parseInt(f.count.value) || 1));
        const groupId = crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
        const batch = writeBatch(db);
        for (let i = 0; i < count; i++) {
          let due = addMonths(f.dueDate.value, i); if (f.weekend.checked) due = weekendToMonday(due);
          batch.set(doc(C("payments")), { ...base, dueDate: due, originalDue: due, installmentNo: i + 1, installmentTotal: count, groupId, paid: false, paidDate: null, delayed: false, createdAt: serverTimestamp(), createdBy: S.user.uid });
        }
        await batch.commit();
      } else {
        let due = f.dueDate.value; if (f.weekend.checked) due = weekendToMonday(due);
        const paid = f.paid.checked;
        const b = writeBatch(db);
        if (p.txId) base.type = "check";
        b.update(D("payments", p.id), { ...base, dueDate: due, paid, paidDate: paid ? (f.paidDate.value || today()) : null });
        if (p.txId && S.txs.has(p.txId)) b.update(D("transactions", p.txId), { amount, check: { party: base.party, checkNo: base.checkNo, dueDate: due } });
        await b.commit();
      }
      closeModal(); toast(t("saved"));
    } catch (er) { $("#ferr").textContent = er.message; }
  };
}
function delayForm(p) {
  openModal(`${t("delay")}: ${esc(p.title)}`, `<form id="f">
    <div class="muted">${t("dueDate")}: <b>${fmtD(p.dueDate)}</b>${p.delayed ? ` · ${t("originalDue")}: ${fmtD(p.originalDue)}` : ""}</div>
    <label>${t("delayTo")} *</label><input type="date" name="d" value="${addMonths(p.dueDate, 1)}" required>
    <label class="check"><input type="checkbox" name="weekend" checked> ${t("weekendMonday")}</label>
    <label>${t("delayReason")}</label><input name="r">
    <div class="err" id="ferr"></div>
    <div class="form-actions"><button type="button" data-act="closeModal">${t("cancel")}</button><button class="btn-primary">${t("save")}</button></div></form>`);
  const f = $("#f");
  f.onsubmit = async (e) => {
    e.preventDefault();
    let d = f.d.value; if (!d) return; if (f.weekend.checked) d = weekendToMonday(d);
    const hist = [...(p.delayHistory || []), { from: p.dueDate, to: d, on: today(), reason: f.r.value.trim() }];
    try {
      const b = writeBatch(db);
      b.update(D("payments", p.id), { dueDate: d, delayed: true, originalDue: p.originalDue || p.dueDate, delayHistory: hist });
      if (p.txId && S.txs.has(p.txId)) b.update(D("transactions", p.txId), { "check.dueDate": d });
      await b.commit(); closeModal(); toast(t("saved"));
    }
    catch (er) { $("#ferr").textContent = er.message; }
  };
}

/* ---------------- projects ---------------- */
function viewProjects() {
  const q = S.q.toLowerCase();
  const list = myProjectIds().map((id) => S.projects.get(id)).filter(Boolean)
    .filter((p) => (S.projStatus === "all" || (p.status || "active") === S.projStatus) && (!q || `${p.name} ${p.type} ${p.address} ${p.ada} ${p.parsel} ${p.pafta}`.toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name));
  return `<h2>${t("projects")}</h2>
    <div class="toolbar"><input id="q" class="grow" placeholder="${t("search")}" value="${esc(S.q)}" data-input="q">
    <select data-change="projStatus" style="width:auto">${["active", "completed", "all"].map((s) => `<option value="${s}" ${S.projStatus === s ? "selected" : ""}>${t(s)}</option>`).join("")}</select>
    ${isAdmin() ? `<button class="btn-primary" data-act="newProject">+ ${t("newProject")}</button>` : ""}</div>
    ${periodChips()}
    ${list.length ? `<div class="grid2">${list.map(projectCard).join("")}</div>` : `<div class="card center muted">${t("noProjects")}</div>`}`;
}
function viewProject(pid) {
  const p = S.projects.get(pid);
  if (!p || !myProjectIds().includes(pid)) return `<div class="card center muted">${t("noAccess")}</div>`;
  const tt = projectTotals(pid);
  const all = txList().filter((x) => x.projectId === pid && inPeriod(x.date));
  const q = S.q.toLowerCase();
  const list = all.filter((x) => (S.txKind === "all" || x.kind === S.txKind) && (!q || `${x.category} ${x.description} ${x.notes}`.toLowerCase().includes(q))).sort((a, b) => b.date.localeCompare(a.date));
  const cats = {}; all.filter((x) => x.kind === "expense").forEach((x) => { const c = x.category || t("expense"); cats[c] = (cats[c] || 0) + x.amount; });
  const catArr = Object.entries(cats).sort((a, b) => b[1] - a[1]); const cmax = Math.max(1, ...catArr.map((c) => c[1]));
  const editable = canEdit(pid);
  return `<div class="toolbar"><a href="#/projects">← ${t("projects")}</a></div>
    <div class="card" style="margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div><h2 style="margin:0">${esc(p.name)}</h2><div class="muted">${esc(p.type || "")}</div></div>
      <span class="badge ${p.status === "completed" ? "green" : ""}">${t(p.status === "completed" ? "completed" : "active")}</span></div>
      <div class="kv">
        ${p.address ? `<div style="grid-column:1/-1"><span>${t("address")}</span>${esc(p.address)} · <a target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.address)}">📍 ${t("openMap")}</a></div>` : ""}
        <div><span>${t("pafta")}</span>${esc(p.pafta || "—")}</div><div><span>${t("ada")}</span>${esc(p.ada || "—")}</div><div><span>${t("parsel")}</span>${esc(p.parsel || "—")}</div>
      </div>
      ${p.notes ? `<div class="muted" style="margin-top:8px">${esc(p.notes)}</div>` : ""}
      ${isAdmin() ? `<div class="form-actions"><button class="btn-sm" data-act="editProject" data-id="${pid}">${t("edit")}</button><button class="btn-sm btn-danger" data-act="delProject" data-id="${pid}">${t("deleteProject")}</button></div>` : ""}
    </div>
    ${periodChips()}
    <div class="grid">
      <div class="card stat inc"><div class="label">${t("incomes")}</div><div class="value">${money(tt.inc)}</div></div>
      <div class="card stat exp"><div class="label">${t("expenses")}</div><div class="value">${money(tt.exp)}</div></div>
      <div class="card stat"><div class="label">${t("balance")}</div><div class="value ${tt.bal >= 0 ? "pos" : "neg"}">${money(tt.bal)}</div></div>
    </div>
    <div class="grid2">
      <div class="card"><div class="section-title"><h3>${t("incomes")} / ${t("expenses")}</h3>
        ${editable ? `<div style="display:flex;gap:6px"><button class="btn-sm btn-green" data-act="newTx" data-kind="income" data-id="${pid}">+ ${t("income")}</button><button class="btn-sm btn-danger" data-act="newTx" data-kind="expense" data-id="${pid}">+ ${t("expense")}</button></div>` : ""}</div>
        <div class="chips">${["all", "income", "expense"].map((k) => `<button class="chip ${S.txKind === k ? "on" : ""}" data-act="txKind" data-v="${k}">${k === "all" ? t("all") : t(k === "income" ? "incomes" : "expenses")}</button>`).join("")}</div>
        <input id="q" placeholder="${t("search")}" value="${esc(S.q)}" data-input="q" style="margin-bottom:6px">
        <div class="list">${list.map((x) => txItem(x, false)).join("") || `<div class="muted">${t("none")}</div>`}</div></div>
      <div class="card"><h3>${t("expenseByCategory")}</h3>${catArr.map(([c, v]) => `<div class="hbar"><div class="top"><span>${esc(c)}</span><b>${money(v)}</b></div><div class="track"><div class="fill" style="width:${(v / cmax) * 100}%"></div></div></div>`).join("") || `<div class="muted">${t("none")}</div>`}</div>
    </div>`;
}
function projectForm(p) {
  const isNew = !p; p = p || { status: "active" };
  openModal(isNew ? t("newProject") : t("edit"), `<form id="f">
    <label>${t("projectName")} *</label><input name="name" value="${esc(p.name || "")}" required>
    <div class="row2"><div><label>${t("projectType")}</label><input name="type" list="ptypes" value="${esc(p.type || "")}"><datalist id="ptypes">${CATEGORIES.projectTypes[LANG].map((c) => `<option value="${esc(c)}">`).join("")}</datalist></div>
    <div><label>${t("status")}</label><select name="status"><option value="active" ${p.status !== "completed" ? "selected" : ""}>${t("active")}</option><option value="completed" ${p.status === "completed" ? "selected" : ""}>${t("completed")}</option></select></div></div>
    <label>${t("address")}</label><textarea name="address" rows="2">${esc(p.address || "")}</textarea>
    <div class="row3"><div><label>${t("pafta")}</label><input name="pafta" value="${esc(p.pafta || "")}"></div><div><label>${t("ada")}</label><input name="ada" value="${esc(p.ada || "")}"></div><div><label>${t("parsel")}</label><input name="parsel" value="${esc(p.parsel || "")}"></div></div>
    <label>${t("notes")}</label><textarea name="notes" rows="2">${esc(p.notes || "")}</textarea>
    <div class="err" id="ferr"></div>
    <div class="form-actions"><button type="button" data-act="closeModal">${t("cancel")}</button><button class="btn-primary">${t("save")}</button></div></form>`);
  const f = $("#f");
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (!f.name.value.trim()) { $("#ferr").textContent = t("required"); return; }
    const data = { name: f.name.value.trim(), type: f.type.value.trim(), status: f.status.value, address: f.address.value.trim(), pafta: f.pafta.value.trim(), ada: f.ada.value.trim(), parsel: f.parsel.value.trim(), notes: f.notes.value.trim() };
    try {
      if (isNew) { const r = await addDoc(C("projects"), { ...data, createdAt: serverTimestamp() }); closeModal(); location.hash = `#/project/${r.id}`; }
      else { await updateDoc(D("projects", p.id), data); closeModal(); }
      toast(t("saved"));
    } catch (er) { $("#ferr").textContent = er.message; }
  };
}
function txForm(pid, x, kind) {
  const isNew = !x; x = x || { kind: kind || "expense", date: today(), payMethod: "cash" };
  const p = S.projects.get(pid);
  const chk = x.check || {};
  const linkedPay = x.paymentId && S.payments.get(x.paymentId);
  openModal(`${esc(p?.name || "")} — ${isNew ? t(x.kind === "income" ? "newIncome" : "newExpense") : t("edit")}`, `<form id="f">
    <label>${t("kind")}</label><select name="kind"><option value="income" ${x.kind === "income" ? "selected" : ""}>${t("income")}</option><option value="expense" ${x.kind === "expense" ? "selected" : ""}>${t("expense")}</option></select>
    <label>${t("category")}</label><input name="category" list="cats" value="${esc(x.category || "")}"><datalist id="cats"></datalist>
    <label>${t("description")}</label><input name="description" value="${esc(x.description || "")}">
    <div class="row2"><div><label>${t("amount")} (₺) *</label><input name="amount" inputmode="decimal" value="${x.amount ?? ""}" required></div>
    <div><label>${t("date")} *</label><input type="date" name="date" value="${x.date}" required></div></div>
    <div id="methodBox"><label>${t("payMethod")}</label><select name="method"><option value="cash" ${x.payMethod !== "check" ? "selected" : ""}>${t("cashTransfer")}</option><option value="check" ${x.payMethod === "check" ? "selected" : ""}>🧾 ${t("check")}</option></select>
      <div id="chkBox" class="card" style="margin-top:8px;background:#f6f8fb">
        <div class="row2"><div><label>${t("party")}</label><input name="party" value="${esc(chk.party || "")}"></div><div><label>${t("checkNo")}</label><input name="checkNo" value="${esc(chk.checkNo || "")}"></div></div>
        <label>${t("dueDate")} *</label><input type="date" name="checkDue" value="${linkedPay ? linkedPay.dueDate : (chk.dueDate || addMonths(today(), 1))}">
        <label class="check"><input type="checkbox" name="weekend" checked> ${t("weekendMonday")}</label>
        <div class="muted" style="font-size:12px">${t("chequeInfo")}</div>
      </div></div>
    <label>${t("notes")}</label><textarea name="notes" rows="2">${esc(x.notes || "")}</textarea>
    <div class="err" id="ferr"></div>
    <div class="form-actions"><button type="button" data-act="closeModal">${t("cancel")}</button><button class="btn-primary">${t("save")}</button></div></form>`);
  const f = $("#f");
  const fill = () => { $("#cats").innerHTML = CATEGORIES[f.kind.value][LANG].map((c) => `<option value="${esc(c)}">`).join(""); };
  const toggle = () => { $("#methodBox").style.display = f.kind.value === "expense" ? "block" : "none"; $("#chkBox").style.display = f.method.value === "check" ? "block" : "none"; };
  f.kind.onchange = () => { fill(); toggle(); }; f.method.onchange = toggle; fill(); toggle();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const amount = parseAmount(f.amount.value);
    if (!amount || !f.date.value) { $("#ferr").textContent = t("required"); return; }
    const data = { kind: f.kind.value, category: f.category.value.trim(), description: f.description.value.trim(), amount, date: f.date.value, notes: f.notes.value.trim() };
    const isCheck = data.kind === "expense" && f.method.value === "check";
    if (isCheck && !f.checkDue.value) { $("#ferr").textContent = t("required"); return; }
    try {
      const b = writeBatch(db);
      const txRef = isNew ? doc(C("transactions")) : D("transactions", x.id);
      data.payMethod = isCheck ? "check" : "cash";
      if (isCheck) {
        let due = f.checkDue.value; if (f.weekend.checked) due = weekendToMonday(due);
        const party = f.party.value.trim(), checkNo = f.checkNo.value.trim();
        data.check = { party, checkNo, dueDate: due };
        const title = [data.category, data.description].filter(Boolean).join(" — ") || t("check");
        const payFields = { type: "check", title, party, checkNo, amount, dueDate: due, projectId: pid, txId: txRef.id };
        if (x.paymentId) { b.set(D("payments", x.paymentId), payFields, { merge: true }); data.paymentId = x.paymentId; }
        else {
          const payRef = doc(C("payments"));
          b.set(payRef, { ...payFields, notes: "", originalDue: due, installmentNo: 1, installmentTotal: 1, groupId: payRef.id, paid: false, paidDate: null, delayed: false, createdAt: serverTimestamp(), createdBy: S.user.uid });
          data.paymentId = payRef.id;
        }
      } else {
        if (x.paymentId) b.delete(D("payments", x.paymentId));
        data.check = null; data.paymentId = null;
      }
      if (isNew) b.set(txRef, { ...data, projectId: pid, createdAt: serverTimestamp(), createdBy: S.user.uid, createdByName: S.profile.name || S.user.email });
      else b.update(txRef, data);
      await b.commit();
      closeModal(); toast(t("saved"));
    } catch (er) { $("#ferr").textContent = er.message; }
  };
}

/* ---------------- users ---------------- */
function viewUsers() {
  const list = [...S.users.values()].sort((a, b) => (a.role === "admin" ? -1 : 0) - (b.role === "admin" ? -1 : 0) || (a.name || "").localeCompare(b.name || ""));
  return `<div class="section-title"><h2>${t("users")}</h2><button class="btn-primary" data-act="newUser">+ ${t("newUser")}</button></div>
    <div class="muted" style="margin-bottom:12px;font-size:13px">${t("roleInfo")}</div>
    <div class="card"><div class="list">${list.map((u) => {
      const pn = u.role === "admin" ? t("all") : (u.projects || []).map((id) => S.projects.get(id)?.name).filter(Boolean).join(", ") || "—";
      return `<div class="item"><div class="main"><div class="t1">${esc(u.name || u.email)} ${u.id === S.user.uid ? `<span class="muted">(${t("you")})</span>` : ""}</div>
        <div class="t2">${esc(u.email)}</div><div class="t2">🏗️ ${esc(pn)}</div></div>
        <div style="text-align:right"><span class="badge ${u.role === "admin" ? "amber" : u.role === "user" ? "" : "green"}">${t(u.role)}</span>${u.active ? "" : ` <span class="badge red">✕</span>`}
        <div class="acts" style="margin-top:6px"><button class="btn-sm" data-act="editUser" data-id="${u.id}">${t("edit")}</button></div></div></div>`;
    }).join("")}</div></div>`;
}
function userForm(u) {
  const isNew = !u; u = u || { role: "observer", active: true, projects: [] };
  const self = u.id === S.user.uid;
  const projects = [...S.projects.values()].sort((a, b) => a.name.localeCompare(b.name));
  openModal(isNew ? t("newUser") : esc(u.name || u.email), `<form id="f">
    <label>${t("name")} *</label><input name="name" value="${esc(u.name || "")}" required>
    <label>${t("email")} *</label><input name="email" type="email" value="${esc(u.email || "")}" ${isNew ? "required" : "disabled"}>
    ${isNew ? `<label>${t("password")} *</label><input name="password" type="text" minlength="6" required autocomplete="new-password">` : ""}
    <div class="row2"><div><label>${t("role")}</label><select name="role" ${self ? "disabled" : ""}>${["admin", "user", "observer"].map((r) => `<option value="${r}" ${u.role === r ? "selected" : ""}>${t(r)}</option>`).join("")}</select></div>
    <div><label>&nbsp;</label><label class="check"><input type="checkbox" name="active" ${u.active ? "checked" : ""} ${self ? "disabled" : ""}> ${t("accountActive")}</label></div></div>
    <div id="projBox"><label>${t("assignedProjects")}</label>
      <div class="card" style="padding:6px 10px;max-height:220px;overflow:auto">${projects.map((p) => `<label class="check" style="margin:6px 0"><input type="checkbox" name="proj" value="${p.id}" ${(u.projects || []).includes(p.id) ? "checked" : ""}> ${esc(p.name)}</label>`).join("") || `<span class="muted">${t("noProjects")}</span>`}</div></div>
    ${!isNew ? `<div style="margin-top:10px"><button type="button" class="btn-sm" data-act="resetPw" data-email="${esc(u.email)}">✉ ${t("sendReset")}</button></div>` : ""}
    <div class="err" id="ferr"></div>
    <div class="form-actions"><button type="button" data-act="closeModal">${t("cancel")}</button><button class="btn-primary">${t("save")}</button></div></form>`);
  const f = $("#f");
  const toggle = () => $("#projBox").style.display = f.role.value === "admin" ? "none" : "block";
  f.role.onchange = toggle; toggle();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const projectsSel = [...f.querySelectorAll("input[name=proj]:checked")].map((i) => i.value);
    const data = { name: f.name.value.trim(), role: self ? "admin" : f.role.value, active: self ? true : f.active.checked, projects: projectsSel };
    if (!data.name) { $("#ferr").textContent = t("required"); return; }
    const btn = f.querySelector(".btn-primary"); btn.disabled = true;
    try {
      if (isNew) {
        if (f.password.value.length < 6) throw new Error(t("minPass"));
        // create the login with a separate Firebase instance so the admin stays signed in
        const sec = initializeApp(firebaseConfig, "sec-" + Date.now());
        try {
          const sAuth = initializeAuth(sec, { persistence: inMemoryPersistence });
          const cred = await createUserWithEmailAndPassword(sAuth, f.email.value.trim(), f.password.value);
          await setDoc(doc(db, "users", cred.user.uid), { ...data, orgId: S.profile.orgId, email: f.email.value.trim().toLowerCase(), createdAt: serverTimestamp() });
          await signOut(sAuth);
        } finally { await deleteApp(sec); }
        toast(t("userCreated"));
      } else {
        await updateDoc(doc(db, "users", u.id), data); toast(t("saved"));
      }
      closeModal();
    } catch (er) { $("#ferr").textContent = er.message; btn.disabled = false; }
  };
}

/* ---------------- settings ---------------- */
function viewSettings() {
  const hasPin = !!localStorage.getItem(pinKey());
  return `<h2>${t("settings")}</h2>
    <div class="card" style="margin-bottom:12px"><h3>${t("language")}</h3><div class="chips"><button class="chip ${LANG === "tr" ? "on" : ""}" data-act="lang" data-v="tr">Türkçe</button><button class="chip ${LANG === "en" ? "on" : ""}" data-act="lang" data-v="en">English</button></div></div>
    <div class="card" style="margin-bottom:12px"><h3>${t("security")}</h3><div class="muted" style="margin-bottom:10px">${hasPin ? "🔒 " + t("pinOn") : "🔓 " + t("pinOff")}</div>
      <button data-act="changePin">${t("changePin")}</button> ${hasPin ? `<button class="btn-danger" data-act="removePin">${t("removePin")}</button>` : ""}</div>
    <div class="card" style="margin-bottom:12px"><h3>${t("company")}</h3><div>${esc(S.org?.name || "")}</div>
      ${isAdmin() ? `<div style="margin-top:10px"><button data-act="renameOrg">${t("rename")}</button></div>` : ""}</div>
    <div class="card" style="margin-bottom:12px"><h3>${t("account")}</h3><div>${esc(S.profile.name || "")}</div><div class="muted">${esc(S.user.email)} · ${t(S.profile.role)}</div>
      <div style="margin-top:10px"><button class="btn-danger" data-act="logout">${t("logout")}</button></div></div>
    <div class="card"><h3>${t("about")}</h3><div class="muted">${t("appName")} · ${t("version")} ${APP_VERSION}</div><div class="muted" style="margin-top:6px">${t("iphoneHint")}</div></div>`;
}

/* ---------------- modal & confirm ---------------- */
function openModal(title, html) { $("#modalTitle").innerHTML = title; $("#modalBody").innerHTML = html; $("#modal").classList.remove("hidden"); const first = $("#modalBody input:not([type=checkbox]):not([disabled])"); if (first && window.innerWidth > 700) first.focus(); }
function closeModal() { $("#modal").classList.add("hidden"); $("#modalBody").innerHTML = ""; }
$("#modalClose").onclick = closeModal;
$("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
function ask(message, buttons) {
  return new Promise((resolve) => {
    openModal("", `<p style="font-size:16px">${esc(message)}</p><div class="form-actions">${buttons.map((b, i) => `<button class="${b.cls || ""}" data-i="${i}">${esc(b.label)}</button>`).join("")}</div>`);
    $("#modalBody").querySelectorAll("button[data-i]").forEach((btn) => btn.onclick = () => { closeModal(); resolve(buttons[btn.dataset.i].value); });
  });
}
const confirmDel = (msg) => ask(msg || t("confirmDelete"), [{ label: t("cancel"), value: false }, { label: t("delete"), value: true, cls: "btn-danger" }]);

/* ---------------- actions (event delegation) ---------------- */
const actions = {
  go: (el) => { if (el.dataset.type) S.payType = el.dataset.type; location.hash = el.dataset.v; },
  period: (el) => { S.period = el.dataset.v; render(); },
  payType: (el) => { S.payType = el.dataset.v; render(); },
  txKind: (el) => { S.txKind = el.dataset.v; render(); },
  closeModal,
  newPay: () => paymentForm(),
  editPay: (el) => paymentForm(S.payments.get(el.dataset.id)),
  delayPay: (el) => delayForm(S.payments.get(el.dataset.id)),
  pay: async (el) => { await updateDoc(D("payments", el.dataset.id), { paid: true, paidDate: today() }); toast(t("paid") + " ✓"); },
  unpay: async (el) => { await updateDoc(D("payments", el.dataset.id), { paid: false, paidDate: null }); },
  delPay: async (el) => {
    const p = S.payments.get(el.dataset.id);
    if (p.txId) {
      if (!(await confirmDel(t("deleteChequeTx")))) return;
      const b = writeBatch(db); b.delete(D("payments", p.id)); if (S.txs.has(p.txId)) b.delete(D("transactions", p.txId)); await b.commit(); toast(t("deleted")); return;
    }
    const group = payList().filter((x) => x.groupId && x.groupId === p.groupId);
    let choice;
    if (group.length > 1) choice = await ask(t("deleteGroup"), [{ label: t("cancel"), value: false }, { label: t("onlyThis"), value: "one", cls: "btn-danger" }, { label: `${t("allInstallments")} (${group.length})`, value: "all", cls: "btn-danger" }]);
    else choice = (await confirmDel()) && "one";
    if (!choice) return;
    const ids = choice === "all" ? group.map((x) => x.id) : [p.id];
    for (let i = 0; i < ids.length; i += 400) { const b = writeBatch(db); ids.slice(i, i + 400).forEach((id) => b.delete(D("payments", id))); await b.commit(); }
    toast(t("deleted"));
  },
  newProject: () => projectForm(),
  editProject: (el) => projectForm(S.projects.get(el.dataset.id)),
  delProject: async (el) => {
    if (!(await confirmDel(t("deleteProjectConfirm")))) return;
    const pid = el.dataset.id;
    const snap = await getDocs(query(C("transactions"), where("projectId", "==", pid)));
    const ids = snap.docs.map((d) => d.id);
    const payIds = snap.docs.map((d) => d.data().paymentId).filter(Boolean);
    for (let i = 0; i < ids.length; i += 400) { const b = writeBatch(db); ids.slice(i, i + 400).forEach((id) => b.delete(D("transactions", id))); await b.commit(); }
    for (let i = 0; i < payIds.length; i += 400) { const b = writeBatch(db); payIds.slice(i, i + 400).forEach((id) => b.delete(D("payments", id))); await b.commit(); }
    await deleteDoc(D("projects", pid));
    location.hash = "#/projects"; toast(t("deleted"));
  },
  newTx: (el) => txForm(el.dataset.id, null, el.dataset.kind),
  editTx: (el) => { const x = S.txs.get(el.dataset.id); txForm(x.projectId, x); },
  delTx: async (el) => {
    const x = S.txs.get(el.dataset.id);
    if (!(await confirmDel(x?.paymentId ? t("deleteTxCheque") : undefined))) return;
    const b = writeBatch(db); b.delete(D("transactions", el.dataset.id)); if (x?.paymentId) b.delete(D("payments", x.paymentId)); await b.commit(); toast(t("deleted"));
  },
  newUser: () => userForm(),
  editUser: (el) => userForm(S.users.get(el.dataset.id)),
  resetPw: async (el) => { try { await sendPasswordResetEmail(auth, el.dataset.email); toast(t("resetSent")); } catch (e) { toast(e.message); } },
  lang: (el) => { setLang(el.dataset.v); render(); },
  changePin: () => showPinSetup(true),
  removePin: async () => { if (await ask(t("removePin") + "?", [{ label: t("no"), value: false }, { label: t("yes"), value: true, cls: "btn-danger" }])) { localStorage.removeItem(pinKey()); toast(t("pinRemoved")); render(); } },
  logout: () => signOut(auth),
  renameOrg: () => {
    openModal(t("rename"), `<form id="f"><label>${t("companyName")}</label><input name="n" required value="${esc(S.org?.name || "")}"><div class="err" id="ferr"></div>
      <div class="form-actions"><button type="button" data-act="closeModal">${t("cancel")}</button><button class="btn-primary">${t("save")}</button></div></form>`);
    $("#f").onsubmit = async (e) => { e.preventDefault(); const n = e.target.n.value.trim(); if (!n) return;
      try { await updateDoc(doc(db, "orgs", S.profile.orgId), { name: n }); closeModal(); toast(t("saved")); } catch (er) { $("#ferr").textContent = er.message; } };
  },
};
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-act]"); if (!el) return;
  const fn = actions[el.dataset.act]; if (!fn) return;
  e.preventDefault(); e.stopPropagation();
  try { await fn(el); } catch (er) { console.error(er); toast(t("error") + ": " + er.message); }
});
document.addEventListener("input", (e) => { const k = e.target.dataset?.input; if (k) { S[k] = e.target.value; render(); } });
document.addEventListener("change", (e) => { const k = e.target.dataset?.change; if (k) { S[k] = e.target.value; render(); } });

/* ---------------- PIN lock ---------------- */
const pinKey = () => "pt_pin_" + (S.user?.uid || "");
async function hashPin(pin) {
  const data = new TextEncoder().encode(S.user.uid + ":" + pin);
  if (crypto.subtle) { const h = await crypto.subtle.digest("SHA-256", data); return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join(""); }
  let h = 0; for (const b of data) h = (h * 31 + b) | 0; return "x" + h;
}
let pinBuf = "", pinMode = "unlock", pinFirst = "", pinCancelable = false;
function drawLock(msg = "", err = "") {
  const title = pinMode === "unlock" ? t("enterPin") : pinMode === "set1" ? t("setPin") : t("confirmPin");
  $("#lock").innerHTML = `<img src="icon-192.png" alt=""><div style="font-size:18px;font-weight:600">${title}</div>
    <div class="pin-dots" id="dots">${Array.from({ length: pinMode === "unlock" ? Number(localStorage.getItem(pinKey() + "_len") || 6) : Math.max(4, pinBuf.length) }, (_, i) => `<i class="${i < pinBuf.length ? "f" : ""}"></i>`).join("")}</div>
    <div class="pin-err">${esc(err || msg)}</div>
    <div class="keypad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button data-k="${n}">${n}</button>`).join("")}
      <button class="ghost" data-k="ok">OK</button><button data-k="0">0</button><button class="ghost" data-k="del">⌫</button></div>
    ${pinMode === "unlock" ? `<button class="link" data-k="forgot">${t("forgotPin")}</button>` : pinCancelable ? `<button class="link" data-k="cancel">${t("cancel")}</button>` : ""}`;
  if (err) $("#dots").classList.add("shake");
}
async function pinPress(k) {
  if (k === "del") { pinBuf = pinBuf.slice(0, -1); return drawLock(); }
  if (k === "forgot") { localStorage.removeItem(pinKey()); hideLock(); return signOut(auth); }
  if (k === "cancel") { pinBuf = ""; return hideLock(); }
  if (k !== "ok") { if (pinBuf.length < 6) pinBuf += k; drawLock(); }
  // auto-check when unlocking and the stored length is reached, or on OK
  if (pinMode === "unlock") {
    const stored = localStorage.getItem(pinKey()); const len = Number(localStorage.getItem(pinKey() + "_len") || 0);
    if (k === "ok" || (len && pinBuf.length === len)) {
      if ((await hashPin(pinBuf)) === stored) { pinBuf = ""; hideLock(); }
      else { pinBuf = ""; drawLock("", t("pinWrong")); }
    }
    return;
  }
  if (k !== "ok") return;
  if (pinBuf.length < 4) { pinBuf = ""; return drawLock("", t("pinLen")); }
  if (pinMode === "set1") { pinFirst = pinBuf; pinBuf = ""; pinMode = "set2"; return drawLock(); }
  if (pinBuf !== pinFirst) { pinBuf = ""; pinFirst = ""; pinMode = "set1"; return drawLock("", t("pinMismatch")); }
  localStorage.setItem(pinKey(), await hashPin(pinBuf)); localStorage.setItem(pinKey() + "_len", String(pinBuf.length));
  pinBuf = ""; hideLock(); toast(t("pinSaved")); render();
}
$("#lock").addEventListener("click", (e) => { const b = e.target.closest("[data-k]"); if (b) pinPress(b.dataset.k); });
document.addEventListener("keydown", (e) => {
  if ($("#lock").classList.contains("hidden")) return;
  if (/^\d$/.test(e.key)) pinPress(e.key); else if (e.key === "Backspace") pinPress("del"); else if (e.key === "Enter") pinPress("ok");
});
function showLock() { if (!localStorage.getItem(pinKey())) return; pinMode = "unlock"; pinBuf = ""; S.locked = true; $("#lock").classList.remove("hidden"); drawLock(); }
function showPinSetup(cancelable) { pinMode = "set1"; pinBuf = ""; pinFirst = ""; pinCancelable = cancelable; $("#lock").classList.remove("hidden"); drawLock(); }
function hideLock() { S.locked = false; $("#lock").classList.add("hidden"); }
// lock whenever the app goes to the background (Android + iPhone + browser tab)
document.addEventListener("visibilitychange", () => { if (document.hidden && S.user && S.profile?.active && localStorage.getItem(pinKey())) showLock(); });

/* ---------------- auth screens ---------------- */
function shell(show) { $("#topbar").classList.toggle("hidden", !show); $("#tabbar").classList.toggle("hidden", !show); }
const langSwitch = () => `<div class="langsw"><button class="chip ${LANG === "tr" ? "on" : ""}" data-lang="tr">Türkçe</button> <button class="chip ${LANG === "en" ? "on" : ""}" data-lang="en">English</button></div>`;
const logoHtml = () => `<div class="logo"><img src="icon-192.png" alt=""><h1>${t("appName")}</h1></div>`;
let pendingCompany = null, creatingCompany = false;
async function createCompany(company, name) {
  if (creatingCompany) return; creatingCompany = true;
  try {
    const orgRef = doc(collection(db, "orgs"));
    const b = writeBatch(db);
    b.set(orgRef, { name: company, ownerUid: S.user.uid, createdAt: serverTimestamp() });
    b.set(doc(db, "users", S.user.uid), { name, email: (S.user.email || "").toLowerCase(), role: "admin", active: true, projects: [], orgId: orgRef.id, createdAt: serverTimestamp() });
    await b.commit();
  } finally { creatingCompany = false; pendingCompany = null; }
}
function renderSignedOut(mode = "login") {
  shell(false);
  if (!configured) { $("#view").innerHTML = `<div class="auth card center">${t("configMissing")}</div>`; return; }
  if (mode === "signup") {
    $("#view").innerHTML = `<div class="auth">${logoHtml()}<div class="card"><h3>${t("signup")}</h3><div class="muted" style="font-size:13px">${t("signupInfo")}</div>
      <form id="af"><label>${t("companyName")}</label><input name="company" required><label>${t("name")}</label><input name="name" required>
      <label>${t("email")}</label><input name="email" type="email" required autocomplete="username">
      <label>${t("password")}</label><input name="password" type="password" minlength="6" required autocomplete="new-password"><div class="err" id="aerr"></div>
      <button class="btn-primary full" style="margin-top:10px">${t("signup")}</button></form>
      <div style="text-align:center;margin-top:12px"><a href="#" id="swap">${t("haveAccount")}</a></div></div>${langSwitch()}</div>`;
    $("#af").onsubmit = async (e) => {
      e.preventDefault(); const f = e.target;
      if (f.password.value.length < 6) { $("#aerr").textContent = t("minPass"); return; }
      pendingCompany = { company: f.company.value.trim(), name: f.name.value.trim() };
      try { await createUserWithEmailAndPassword(auth, f.email.value.trim(), f.password.value); }
      catch (er) { pendingCompany = null; $("#aerr").textContent = er.code === "auth/email-already-in-use" ? t("emailUsed") : er.message; }
    };
    $("#swap").onclick = (e) => { e.preventDefault(); renderSignedOut("login"); };
  } else {
    $("#view").innerHTML = `<div class="auth">${logoHtml()}<div class="card"><form id="af"><label>${t("email")}</label><input name="email" type="email" required autocomplete="username">
      <label>${t("password")}</label><input name="password" type="password" required autocomplete="current-password"><div class="err" id="aerr"></div>
      <button class="btn-primary full" style="margin-top:10px">${t("login")}</button></form>
      <div style="text-align:center;margin-top:12px"><a href="#" id="forgot">${t("forgotPassword")}</a></div>
      <div style="text-align:center;margin-top:14px;padding-top:12px;border-top:1px solid var(--line)"><a href="#" id="swap"><b>${t("noAccount")}</b></a></div></div>${langSwitch()}</div>`;
    $("#af").onsubmit = async (e) => {
      e.preventDefault(); const f = e.target;
      try { await signInWithEmailAndPassword(auth, f.email.value.trim(), f.password.value); } catch (er) { $("#aerr").textContent = er.code === "auth/invalid-credential" ? t("wrongLogin") : er.message; }
    };
    $("#forgot").onclick = async (e) => { e.preventDefault(); const em = $("#af").email.value.trim(); if (!em) { $("#aerr").textContent = t("email") + "?"; return; } try { await sendPasswordResetEmail(auth, em); $("#aerr").textContent = t("resetSent"); } catch (er) { $("#aerr").textContent = er.message; } };
    $("#swap").onclick = (e) => { e.preventDefault(); renderSignedOut("signup"); };
  }
  $("#view").querySelectorAll("[data-lang]").forEach((b) => b.onclick = () => { setLang(b.dataset.lang); renderSignedOut(mode); });
}
// signed in, but no company yet (e.g. sign-up interrupted): let them create one
function renderCreateCompany() {
  shell(false);
  $("#view").innerHTML = `<div class="auth">${logoHtml()}<div class="card"><h3>${t("createCompany")}</h3><div class="muted" style="font-size:13px">${t("signupInfo")}</div>
    <form id="af"><label>${t("companyName")}</label><input name="company" required><label>${t("name")}</label><input name="name" required value="${esc(S.profile?.name || "")}">
    <div class="err" id="aerr"></div><button class="btn-primary full" style="margin-top:10px">${t("createCompany")}</button></form>
    <div style="text-align:center;margin-top:12px"><a href="#" data-act="logout">${t("logout")}</a></div></div></div>`;
  $("#af").onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    try { await createCompany(f.company.value.trim(), f.name.value.trim()); } catch (er) { $("#aerr").textContent = er.message; }
  };
}

if (!configured) renderSignedOut();
else onAuthStateChanged(auth, (user) => {
  if (profileUnsub) { profileUnsub(); profileUnsub = null; }
  stopData(); S.user = user; S.profile = null; S.org = null; closeModal();
  if (!user) { hideLock(); renderSignedOut(); return; }
  let first = true;
  profileUnsub = onSnapshot(doc(db, "users", user.uid), (d) => {
    S.profile = d.exists() ? d.data() : null;
    if (!S.profile || !S.profile.orgId) {
      stopData();
      if (pendingCompany) { $("#view").innerHTML = `<div class="center muted">…</div>`; createCompany(pendingCompany.company, pendingCompany.name).catch((er) => { renderCreateCompany(); $("#aerr").textContent = er.message; }); }
      else if (!creatingCompany) renderCreateCompany();
      return;
    }
    if (!S.profile.active) {
      stopData(); shell(false);
      $("#view").innerHTML = `<div class="auth card center"><p>${t("notActive")}</p><button data-act="logout">${t("logout")}</button></div>`;
      return;
    }
    shell(true); startData(); render();
    if (first) { first = false; if (localStorage.getItem(pinKey())) showLock(); else showPinSetup(false); }
  }, (e) => console.warn(e));
});

/* ---------------- PWA ---------------- */
if ("serviceWorker" in navigator && !window.Capacitor && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
