/* ==========================================================
   POS — main screen controller (sell, queue, pay, reports)
   ========================================================== */

import { SHOP, CATEGORIES, MENU, fmtQueue, STAMP_RULE } from "./config.js";
import { auth } from "./auth.js";
import { store, dayRange } from "./store.js";
import { promptPayPayload } from "./promptpay.js";
import { initLock } from "./lock.js";
import { t, locale, pickField, optionLabel, applyI18n, bindLangButtons, onLangChange } from "./i18n.js";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const money = (n) => "฿" + Number(n).toLocaleString(locale(), { maximumFractionDigits: 0 });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const itemName = (m) => pickField(m, "name");
const catLabel = (c) => pickField(c, "label");

/* ---------- ui state (not persisted) ---------- */
const ui = {
  orderType: "dine",  // dine | takeaway | delivery — applies to the next bill only
  customerPhone: "",  // optional, for stamps — applies to the next bill only
  category: CATEGORIES[0].id,
  cart: [],           // { key, id, name, price, qty, option }
  scopeFromStore: "store",
};

/* ---------- toast ---------- */
let toastTimer;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 2200);
}

/* ---------- modal host ---------- */
function openModal(html, { onMount } = {}) {
  const m = $("#modal");
  m.innerHTML = html;
  m.hidden = false;
  m.onclick = (e) => { if (e.target === m) closeModal(); };
  onMount?.(m);
  return m;
}
function closeModal() { $("#modal").hidden = true; $("#modal").innerHTML = ""; }

/* ==========================================================
   APP SHELL
   ========================================================== */
function showApp() {
  $("#lockScreen").hidden = true;
  $("#app").hidden = false;
  applyRoleVisibility();
  renderAll();
}
function hideApp() {
  $("#app").hidden = true;
  $("#reports").hidden = true;
  $("#lockScreen").hidden = false;
  closeModal();
}
auth.onChange((user) => { if (!user) hideApp(); });

function applyRoleVisibility() {
  $$("[data-owner-only]").forEach((el) => (el.hidden = !auth.can("viewReports")));
  $$("[data-edit-only]").forEach((el) => (el.hidden = !auth.can("editMenu")));
  $("#userLine").textContent = `${auth.user?.name ?? ""} · ${t("role." + (auth.user?.role ?? "staff"))}`;
  $("#shopName").textContent = SHOP.name;
}

$("#btnLock").onclick = () => auth.lock();
$("#btnMenuAdmin").onclick = () => openMenuPage();

/* ==========================================================
   SCOPE (store / event) + EVENT BAR
   ========================================================== */
function currentScope() { return store.get().activeScope; }
function currentEvent() {
  const s = store.get();
  return s.events.find((e) => e.id === s.activeScope) ?? null;
}

$$(".mode-switch button").forEach((b) =>
  b.addEventListener("click", () => {
    const scope = b.dataset.scope;
    if (scope === "event") {
      const open = store.get().events.filter((e) => e.status === "open");
      if (!open.length) {
        if (auth.can("manageEvents")) $("#btnNewEvent").click();   // no open event yet: open one now
        else toast(t("event.needOpen"));
        return;
      }
      const target = store.get().activeScope !== "store" ? store.get().activeScope : open[0].id;
      store.setScope(target, auth.actor());
    } else {
      store.setScope("store", auth.actor());
    }
    ui.cart = [];
    renderAll();
  })
);

$("#eventSelect").addEventListener("change", (e) => {
  store.setScope(e.target.value, auth.actor());
  ui.cart = [];
  renderAll();
});

$("#btnNewEvent").onclick = () => {
  if (!auth.can("manageEvents")) return toast(t("perm.denied"));
  const today = new Date().toISOString().slice(0, 10);
  openModal(`
    <form class="sheet" id="evForm">
      <h2>${t("event.formTitle")}</h2>
      <input class="field" name="name" placeholder="${t("event.namePh")}" required />
      <input class="field" name="place" placeholder="${t("event.placePh")}" />
      <input class="field" name="date" type="date" value="${today}" required />
      <div class="pay-row">
        <button type="button" class="btn btn--ghost" data-close>${t("common.cancel")}</button>
        <button class="btn btn--brand" type="submit">${t("event.open")}</button>
      </div>
    </form>`, {
    onMount(m) {
      m.querySelector("[data-close]").onclick = closeModal;
      m.querySelector("#evForm").onsubmit = (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        store.createEvent({ name: f.get("name"), place: f.get("place"), date: f.get("date") }, auth.actor());
        store.setScope(store.get().events.at(-1).id, auth.actor());
        closeModal();
        renderAll();
        toast(t("event.opened"));
      };
    },
  });
};

$("#btnCloseEvent").onclick = () => {
  const ev = currentEvent();
  if (!ev) return;
  openModal(`
    <div class="sheet">
      <h2>${t("event.closeTitle", { name: esc(ev.name) })}</h2>
      <p class="muted" style="margin:0">${t("event.closeNote")}</p>
      <div class="pay-row">
        <button class="btn btn--ghost" data-close>${t("common.cancel")}</button>
        <button class="btn btn--brand" id="confirmClose">${t("event.closeConfirm")}</button>
      </div>
    </div>`, {
    onMount(m) {
      m.querySelector("[data-close]").onclick = closeModal;
      m.querySelector("#confirmClose").onclick = () => {
        store.closeEvent(ev.id, auth.actor());
        store.setScope("store", auth.actor());
        closeModal();
        renderAll();
        toast(t("event.closed"));
      };
    },
  });
};

function renderScope() {
  const scope = currentScope();
  const isEvent = scope !== "store";
  $$(".mode-switch button").forEach((b) =>
    b.setAttribute("aria-pressed", String((b.dataset.scope === "event") === isEvent))
  );
  $("#eventBar").hidden = !isEvent && !store.get().events.length;

  const open = store.get().events.filter((e) => e.status === "open");
  $("#eventSelect").innerHTML = open
    .map((e) => `<option value="${e.id}" ${e.id === scope ? "selected" : ""}>${esc(e.name)} · ${esc(e.date)}</option>`)
    .join("");
  $("#eventSelect").hidden = !isEvent;
  $("#btnNewEvent").hidden = !auth.can("manageEvents");
  $("#btnCloseEvent").hidden = !isEvent || !auth.can("manageEvents");
  $("#eventChip").textContent = isEvent
    ? t("event.chip", { name: currentEvent()?.name ?? "—" })
    : t("mode.store");
  $("#eventBar").hidden = !isEvent;
}

/* ==========================================================
   MENU
   ========================================================== */
function renderCategories() {
  $("#categories").innerHTML = CATEGORIES.map(
    (c) => `<button data-cat="${c.id}" aria-pressed="${c.id === ui.category}">${esc(catLabel(c))}</button>`
  ).join("");
}
$("#categories").addEventListener("click", (e) => {
  const id = e.target.closest("button")?.dataset.cat;
  if (!id) return;
  ui.category = id;
  renderCategories();
  renderMenu();
});

function renderMenu() {
  const items = currentMenu().filter((m) => m.cat === ui.category && m.active !== false);
  $("#menuGrid").innerHTML = items
    .map(
      (m) => `
      <button class="item" data-id="${m.id}">
        <span class="item__emoji">${m.emoji}</span>
        ${m.badge ? `<span class="item__badge">${esc(pickField(m, "badge"))}</span>` : ""}
        <span class="item__name">${esc(itemName(m))}</span>
        <span class="item__price num">${money(m.price)}</span>
      </button>`
    )
    .join("");
}

$("#menuGrid").addEventListener("click", (e) => {
  const id = e.target.closest(".item")?.dataset.id;
  if (!id) return;
  const item = currentMenu().find((m) => m.id === id);
  if (item.options?.length) openOptions(item);
  else addToCart(item, null);
});

const optDelta = (item, o) => Number(item.optionPrices?.[o] ?? 0);

function openOptions(item) {
  openModal(`
    <div class="sheet">
      <h2>${esc(itemName(item))}</h2>
      <div style="display:grid;gap:12px">
        ${item.options.map((o) => `<button class="btn btn--ghost btn--block" data-opt="${esc(o)}">${esc(optionLabel(o))}${optDelta(item, o) ? ` <span class="num">+${money(optDelta(item, o))}</span>` : ""}</button>`).join("")}
      </div>
    </div>`, {
    onMount(m) {
      $$("[data-opt]", m).forEach((b) => (b.onclick = () => { addToCart(item, b.dataset.opt, optDelta(item, b.dataset.opt)); closeModal(); }));
    },
  });
}

/* ==========================================================
   CART
   ========================================================== */
function addToCart(item, option, delta = 0) {
  const key = item.id + "|" + (option ?? "");
  const line = ui.cart.find((l) => l.key === key);
  if (line) line.qty += 1;
  else ui.cart.push({ key, id: item.id, name: itemName(item), price: item.price + delta, qty: 1, option });
  renderCart();
}
function changeQty(key, delta) {
  const line = ui.cart.find((l) => l.key === key);
  if (!line) return;
  line.qty += delta;
  ui.cart = ui.cart.filter((l) => l.qty > 0);
  renderCart();
}
function cartTotal() { return ui.cart.reduce((s, l) => s + l.price * l.qty, 0); }
function cartCount() { return ui.cart.reduce((s, l) => s + l.qty, 0); }

$("#cartLines").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-d]");
  if (btn) changeQty(btn.dataset.key, Number(btn.dataset.d));
});

function renderCart() {
  renderStampPreview();
  const lines = $("#cartLines");
  if (!ui.cart.length) {
    lines.innerHTML = `<div class="empty"><div><div style="font-size:40px">🛒</div><p>${t("menu.tapHint")}</p></div></div>`;
  } else {
    lines.innerHTML = ui.cart
      .map(
        (l) => `
        <div class="line">
          <div>
            <div class="line__name">${esc(l.name)}</div>
            ${l.option ? `<div class="line__note">${esc(optionLabel(l.option))}</div>` : ""}
            <div class="qty">
              <button data-d="-1" data-key="${esc(l.key)}" aria-label="${t("cart.dec")}">−</button>
              <span class="num">${l.qty}</span>
              <button data-d="1" data-key="${esc(l.key)}" aria-label="${t("cart.inc")}">+</button>
            </div>
          </div>
          <div class="num" style="font-weight:700">${money(l.price * l.qty)}</div>
        </div>`
      )
      .join("");
  }
  const total = cartTotal();
  $("#cartTotal").textContent = money(total);
  $("#handleTotal").textContent = money(total);
  $("#handleCount").textContent = t("cart.count", { n: cartCount() });
  const ready = ui.cart.length > 0 && (currentScope() === "store" || !!currentEvent());
  $("#btnPayCash").disabled = !ready;
  $("#btnPayQR").disabled = !ready;
  $("#btnClear").disabled = !ui.cart.length;
  $("#nextQueue").textContent = fmtQueue((store.get().queueNo[currentScope()] ?? 0) + 1);
}

/* Clearing the cart needs a confirm: one mis-tap would lose the whole order */
$("#btnClear").onclick = () => {
  if (!ui.cart.length) return;
  const n = cartCount();
  openModal(`
    <div class="sheet">
      <h2>${t("clear.title")}</h2>
      <p class="muted" style="margin:0">${t("clear.body", { n, total: money(cartTotal()) })}</p>
      <div class="pay-row">
        <button class="btn btn--ghost" data-close>${t("common.cancel")}</button>
        <button class="btn btn--brand" id="confirmClear" style="background:var(--danger)">${t("clear.go")}</button>
      </div>
    </div>`, {
    onMount(m) {
      m.querySelector("[data-close]").onclick = closeModal;
      m.querySelector("#confirmClear").onclick = () => {
        ui.cart = [];
        closeModal();
        renderCart();
      };
    },
  });
};

/* mobile bottom sheet toggle */
$("#cartHandle").onclick = () => $("#cart").classList.toggle("is-open");

/* ==========================================================
   CHECKOUT — pay-first: order is created as "unpaid" then
   marked paid once the money is confirmed.
   ========================================================== */
function createOrder() {
  const scope = currentScope();
  const orderLines = ui.cart.map((l) => ({ id: l.id, name: l.name, option: l.option, price: l.price, qty: l.qty }));
  const total = cartTotal();
  const phone = ui.customerPhone || null;
  const ok = store.placeOrder({ lines: orderLines, total, orderType: ui.orderType, customerPhone: phone }, auth.actor());
  if (!ok) { toast(t("toast.staleReload")); return null; }
  ui.orderType = "dine";
  ui.customerPhone = "";
  $("#custPhone").value = "";
  syncOrderType();
  const s = store.get();
  const order = s.orders.filter((o) => o.scope === scope).at(-1);
  return order;
}

/* order type switch (dine-in / takeaway / delivery) */
function syncOrderType() {
  $$("#orderType [data-otype]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.otype === ui.orderType)));
}
$$("#orderType [data-otype]").forEach((b) => (b.onclick = () => {
  ui.orderType = b.dataset.otype;
  syncOrderType();
}));

$("#btnPayCash").onclick = () => {
  const order = createOrder();
  if (!order) return;
  openModal(`
    <div class="sheet">
      <h2>${t("cash.title", { q: fmtQueue(order.queue) })}</h2>
      <div class="totals"><span class="totals__label">${t("cash.due")}</span><span class="totals__value num">${money(order.total)}</span></div>
      <label style="display:grid;gap:6px">
        <span class="line__note">${t("cash.received")}</span>
        <input class="field num" id="cashIn" inputmode="numeric" placeholder="${order.total}" />
      </label>
      <div class="totals"><span class="totals__label">${t("cash.change")}</span><span class="totals__value num" id="change">฿0</span></div>
      <div class="pay-row">
        <button class="btn btn--ghost" data-close>${t("common.cancel")}</button>
        <button class="btn btn--brand" id="cashOk" disabled>${t("cash.confirm")}</button>
      </div>
    </div>`, {
    onMount(m) {
      const input = $("#cashIn", m);
      input.oninput = () => {
        const got = Number(input.value || 0);
        const change = got - order.total;
        $("#change", m).textContent = money(Math.max(change, 0));
        $("#cashOk", m).disabled = got < order.total;
      };
      m.querySelector("[data-close]").onclick = () => { closeModal(); };
      $("#cashOk", m).onclick = () => {
        store.markPaid(order.id, "cash", auth.actor());
        ui.cart = [];
        closeModal();
        renderAll();
        toast(t("cash.toast", { q: fmtQueue(order.queue) }));
      };
      input.focus();
    },
  });
};

$("#btnPayQR").onclick = () => {
  const order = createOrder();
  if (!order) return;
  const payload = promptPayPayload({ ...SHOP.promptpay, amount: order.total });
  openModal(`
    <div class="sheet">
      <h2>${t("qr.title", { q: fmtQueue(order.queue) })}</h2>
      <div class="qr-box"><div id="qrHost"></div>
        <div class="num" style="font-size:var(--fs-xl);font-weight:700;color:#1d1f24">${money(order.total)}</div>
      </div>
      <p style="margin:0;color:var(--ink-500);text-align:center">${t("qr.hint")}</p>
      <div class="pay-row">
        <button class="btn btn--ghost" data-close>${t("qr.notPaid")}</button>
        <button class="btn btn--brand" id="qrOk">${t("qr.paid")}</button>
      </div>
    </div>`, {
    onMount(m) {
      const host = $("#qrHost", m);
      if (window.qrcode) {
        const qr = window.qrcode(0, "M");
        qr.addData(payload);
        qr.make();
        host.innerHTML = qr.createSvgTag({ scalable: true });
        host.querySelector("svg").style.cssText = "width:260px;height:260px";
      } else {
        host.innerHTML = `<p style="color:#d64545">${t("qr.loadFail")}</p>`;
      }
      m.querySelector("[data-close]").onclick = () => {
        store.voidOrder(order.id, auth.actor(), t("reason.notPaid"));
        closeModal();
        renderAll();
      };
      $("#qrOk", m).onclick = () => {
        store.markPaid(order.id, "promptpay", auth.actor());
        ui.cart = [];
        closeModal();
        renderAll();
        toast(t("qr.toast", { q: fmtQueue(order.queue) }));
      };
    },
  });
};

/* ==========================================================
   TODAY'S QUEUE — kitchen/counter status buttons
   ========================================================== */
const statusLabel = (s) => t("status." + s);
const NEXT = { paid: "making", making: "ready", ready: "served" };

/* Reasons are fixed choices so the report stays readable. The option value is a
   key; the saved reason text is the translation in the language used at the time. */
const VOID_REASONS = ["reason.unpaidCancel", "reason.mispress", "reason.other"];
const REFUND_REASONS = ["reason.customerChanged", "reason.productIssue", "reason.wrongAmount", "reason.mispress", "reason.other"];

/* Ask for a reason, then cancel an unpaid order or refund a paid one */
function openCancelDialog(order, mode) {
  const reasons = mode === "refund" ? REFUND_REASONS : VOID_REASONS;
  const q = fmtQueue(order.queue);
  const title = mode === "refund" ? t("cancel.titleRefund", { q }) : t("cancel.titleVoid", { q });
  const note = mode === "refund"
    ? t("cancel.noteRefund", { total: money(order.total) })
    : t("cancel.noteVoid");
  openModal(`
    <form class="sheet" id="cancelForm">
      <h2 style="margin:0">${title}</h2>
      <p class="muted" style="margin:0">${note}</p>
      <div class="reason-list" role="radiogroup" aria-label="${t("cancel.reasonAria")}">
        ${reasons.map((r, i) => `
          <label class="reason">
            <input type="radio" name="reason" value="${r}" ${i === 0 ? "checked" : ""} />
            <span>${t(r)}</span>
          </label>`).join("")}
      </div>
      <input class="field" id="reasonOther" placeholder="${t("cancel.otherPh")}" maxlength="80" hidden />
      <div class="error" id="cancelErr"></div>
      <div class="pay-row">
        <button type="button" class="btn btn--ghost" data-close>${t("cancel.keep")}</button>
        <button class="btn btn--brand" type="submit" style="background:var(--danger)">${mode === "refund" ? t("cancel.doRefund") : t("cancel.doVoid")}</button>
      </div>
    </form>`, {
    onMount(m) {
      const form = m.querySelector("#cancelForm");
      const other = m.querySelector("#reasonOther");
      const syncOther = () => {
        const isOther = form.querySelector('input[name="reason"]:checked').value === "reason.other";
        other.hidden = !isOther;
        if (isOther) other.focus();
      };
      form.querySelectorAll('input[name="reason"]').forEach((r) => (r.onchange = syncOther));
      m.querySelector("[data-close]").onclick = () => openQueueModal();
      form.onsubmit = (e) => {
        e.preventDefault();
        const key = form.querySelector('input[name="reason"]:checked').value;
        let reason = t(key);
        if (key === "reason.other") {
          reason = other.value.trim();
          if (!reason) return ($("#cancelErr", m).textContent = t("cancel.needReason"));
        }
        const ok = mode === "refund"
          ? store.refundOrder(order.id, auth.actor(), reason)
          : store.voidOrder(order.id, auth.actor(), reason);
        if (!ok) { toast(t("toast.stale")); return; }
        closeModal();
        renderAll();
        toast(mode === "refund" ? t("cancel.toastRefund", { q }) : t("cancel.toastVoid", { q }));
        openQueueModal();
      };
    },
  });
}

$("#btnQueue").onclick = () => openQueueModal();

function openQueueModal() {
  const scope = currentScope();
  const day = dayRange();
  const list = store.ordersFor(scope, day).slice().reverse();
  const payLabel = (m) => (m === "cash" ? t("pay.cash") : t("pay.promptpay"));
  openModal(`
    <div class="sheet sheet--wide" style="max-height:82dvh;overflow:auto">
      <h2 style="margin:0">${t("queue.title")}</h2>
      <div style="display:grid;gap:10px">
        ${list.length ? list.map((o) => `
          <div class="line queue-row">
            <div>
              <div class="line__name">${t("queue.orderLabel", { q: fmtQueue(o.queue), total: money(o.total) })}</div>
              <div class="line__note">${esc(statusLabel(o.status))}${o.payMethod ? " · " + payLabel(o.payMethod) : ""}${o.refundReason || o.voidReason ? " · " + esc(o.refundReason || o.voidReason) : ""}</div>
            </div>
            <div class="queue-row__actions">
              ${o.status === "unpaid" ? `<button class="btn btn--brand" data-pay="${o.id}">${t("queue.pay")}</button>` : ""}
              ${o.status === "unpaid" && auth.can("voidUnpaid") ? `<button class="btn btn--ghost" data-void="${o.id}">${t("queue.void")}</button>` : ""}
              ${NEXT[o.status] ? `<button class="btn btn--ghost" data-next="${o.id}" data-to="${NEXT[o.status]}">${statusLabel(NEXT[o.status])}</button>` : ""}
              ${["paid", "making", "ready", "served"].includes(o.status) && auth.can("refund") ? `<button class="btn btn--ghost" data-refund="${o.id}" style="color:var(--danger)">${t("queue.refund")}</button>` : ""}
            </div>
          </div>`).join("") : `<p style="color:var(--ink-500)">${t("queue.empty")}</p>`}
      </div>
      <button class="btn btn--ghost btn--block" data-close>${t("common.close")}</button>
    </div>`, {
    onMount(m) {
      const byId = (id) => list.find((x) => x.id === id);
      m.querySelector("[data-close]").onclick = closeModal;
      $$("[data-next]", m).forEach((b) => (b.onclick = () => {
        store.setStatus(b.dataset.next, b.dataset.to, auth.actor());
        closeModal(); renderAll(); openQueueModal();
      }));
      $$("[data-pay]", m).forEach((b) => (b.onclick = () => {
        store.markPaid(b.dataset.pay, "cash", auth.actor());
        closeModal(); renderAll(); openQueueModal();
      }));
      $$("[data-void]", m).forEach((b) => (b.onclick = () => openCancelDialog(byId(b.dataset.void), "void")));
      $$("[data-refund]", m).forEach((b) => (b.onclick = () => openCancelDialog(byId(b.dataset.refund), "refund")));
    },
  });
}

/* ==========================================================
   REPORTS (owner & admin) — pick a date range and see sales
   by day, store vs event, payment method, top items, refunds.
   ========================================================== */
const DAY_MS = 86400000;
const PAID = ["paid", "making", "ready", "served"];
const rep = { preset: "today", from: "", to: "" };   // dates are local YYYY-MM-DD

const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dayStart = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d).getTime(); };
const addDays = (s, n) => { const [y, m, d] = s.split("-").map(Number); return isoDay(new Date(y, m - 1, d + n)); };
const daysBetween = (a, b) => Math.round((dayStart(b) - dayStart(a)) / DAY_MS);
const todayIso = () => isoDay(new Date());
const fmtDay = (s, opts = { day: "numeric", month: "short", year: "numeric" }) =>
  new Date(dayStart(s)).toLocaleDateString(locale(), opts);
const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);

const PRESETS = [
  { id: "today", range: () => [todayIso(), todayIso()] },
  { id: "yesterday", range: () => [addDays(todayIso(), -1), addDays(todayIso(), -1)] },
  { id: "7d", range: () => [addDays(todayIso(), -6), todayIso()] },
  { id: "30d", range: () => [addDays(todayIso(), -29), todayIso()] },
  { id: "month", range: () => [todayIso().slice(0, 8) + "01", todayIso()] },
];

/* Resolve the active range; presets roll forward automatically each day */
function activeRange() {
  if (rep.preset !== "custom") {
    const p = PRESETS.find((x) => x.id === rep.preset) ?? PRESETS[0];
    [rep.from, rep.to] = p.range();
  }
  if (rep.from > rep.to) [rep.from, rep.to] = [rep.to, rep.from];
  return { from: rep.from, to: rep.to };
}

/* Totals for a list of orders. Refunded orders leave revenue but are counted separately. */
function summarize(orders) {
  const paid = orders.filter((o) => PAID.includes(o.status));
  const refunded = orders.filter((o) => o.status === "refunded");
  const sum = (arr) => arr.reduce((s, o) => s + o.total, 0);
  const revenue = sum(paid);
  const byMethod = { cash: 0, promptpay: 0 };
  paid.forEach((o) => { byMethod[o.payMethod === "promptpay" ? "promptpay" : "cash"] += o.total; });
  const items = {};
  paid.forEach((o) => o.lines.forEach((l) => {
    items[l.name] ??= { name: l.name, qty: 0, sum: 0 };
    items[l.name].qty += l.qty;
    items[l.name].sum += l.qty * l.price;
  }));
  return {
    count: paid.length,
    revenue,
    avg: paid.length ? Math.round(revenue / paid.length) : 0,
    refunded,
    refundCount: refunded.length,
    refundTotal: sum(refunded),
    byMethod,
    items: Object.values(items).sort((a, b) => b.sum - a.sum),
  };
}

/* One row per day, newest first. Short ranges show empty days too. */
function dailyRows(orders, from, to) {
  const days = new Map();
  const span = daysBetween(from, to) + 1;
  if (span <= 7) for (let i = 0; i < span; i++) {
    const k = addDays(from, i);
    days.set(k, { day: k, store: 0, event: 0, count: 0 });
  }
  orders.filter((o) => PAID.includes(o.status)).forEach((o) => {
    const k = isoDay(new Date(o.createdAt));
    const row = days.get(k) ?? { day: k, store: 0, event: 0, count: 0 };
    row[o.scope === "store" ? "store" : "event"] += o.total;
    row.count += 1;
    days.set(k, row);
  });
  return [...days.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
}

function renderReports() {
  const { from, to } = activeRange();
  const start = dayStart(from);
  const end = dayStart(addDays(to, 1));
  const s = store.get();
  const inRange = s.orders.filter((o) => o.status !== "void" && o.createdAt >= start && o.createdAt < end);

  const all = summarize(inRange);
  const shop = summarize(inRange.filter((o) => o.scope === "store"));
  const booth = summarize(inRange.filter((o) => o.scope !== "store"));
  const days = dailyRows(inRange, from, to);
  const maxDay = Math.max(1, ...days.map((d) => d.store + d.event));
  const events = s.events
    .filter((e) => e.date >= from && e.date <= to)
    .map((e) => ({ ev: e, sum: summarize(s.orders.filter((o) => o.scope === e.id && o.status !== "void")) }));
  const topItems = all.items.slice(0, 5);
  const maxItem = Math.max(1, ...topItems.map((i) => i.sum));
  const refunds = all.refunded.slice().sort((a, b) => (b.refundedAt ?? 0) - (a.refundedAt ?? 0));
  const log = s.audit.filter((a) => a.t >= start && a.t < end).slice(-50).reverse();
  const rangeLabel = from === to
    ? fmtDay(from, { weekday: "long", day: "numeric", month: "long", year: "numeric" })
    : `${fmtDay(from, { day: "numeric", month: "short" })} – ${fmtDay(to)}`;
  const dt = (ts) => new Date(ts).toLocaleString(locale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const payLabel = (m) => (m === "cash" ? t("pay.cash") : m === "promptpay" ? t("pay.promptpay") : "—");

  $("#reports").innerHTML = `
    <div class="rep-head">
      <button class="btn btn--ghost" id="btnBack">${t("rep.back")}</button>
      <div>
        <h1 class="rep-title">${t("rep.title")}</h1>
        <p class="rep-sub">${esc(rangeLabel)}</p>
      </div>
    </div>

    <div class="card rep-filter">
      <div class="seg" role="group" aria-label="${t("rep.rangeAria")}">
        ${PRESETS.map((p) => `<button type="button" data-preset="${p.id}" aria-pressed="${rep.preset === p.id}">${t("rep.p." + p.id)}</button>`).join("")}
      </div>
      <div class="rep-custom">
        <label>${t("rep.from")} <input class="field" type="date" id="repFrom" value="${from}" max="${todayIso()}" /></label>
        <label>${t("rep.to")} <input class="field" type="date" id="repTo" value="${to}" max="${todayIso()}" /></label>
        <button class="btn btn--ghost" id="repApply">${t("rep.apply")}</button>
      </div>
    </div>

    <div class="kpis">
      <div class="kpi kpi--hero">
        <div class="kpi__label">${t("rep.netSales")}</div>
        <div class="kpi__value num">${money(all.revenue)}</div>
        <div class="kpi__sub">${t("rep.netNote")}</div>
      </div>
      <div class="kpi">
        <div class="kpi__label">${t("rep.paidOrders")}</div>
        <div class="kpi__value num">${all.count}</div>
        <div class="kpi__sub">${t("rep.unitOrders")}</div>
      </div>
      <div class="kpi">
        <div class="kpi__label">${t("rep.avg")}</div>
        <div class="kpi__value num">${money(all.avg)}</div>
      </div>
      <div class="kpi ${all.refundCount ? "kpi--warn" : ""}">
        <div class="kpi__label">${t("rep.refunds")}</div>
        <div class="kpi__value num">${money(all.refundTotal)}</div>
        <div class="kpi__sub">${all.refundCount} ${t("rep.unitOrders")}</div>
      </div>
    </div>

    <div class="grid-2">
      <section class="card">
        <h3>${t("rep.splitTitle")}</h3>
        <div class="split" aria-hidden="true">
          <i style="width:${pct(shop.revenue, all.revenue)}%"></i><i class="split__ev" style="width:${pct(booth.revenue, all.revenue)}%"></i>
        </div>
        <ul class="legend">
          <li><span class="dot"></span><span>${t("rep.store")}</span><b class="num">${money(shop.revenue)}</b><span class="muted num">${shop.count} ${t("rep.unitOrders")} · ${pct(shop.revenue, all.revenue)}%</span></li>
          <li><span class="dot dot--ev"></span><span>${t("rep.events")}</span><b class="num">${money(booth.revenue)}</b><span class="muted num">${booth.count} ${t("rep.unitOrders")} · ${pct(booth.revenue, all.revenue)}%</span></li>
        </ul>
      </section>
      <section class="card">
        <h3>${t("rep.payTitle")}</h3>
        <ul class="legend">
          <li><span>${t("pay.cash")}</span><b class="num">${money(all.byMethod.cash)}</b><span class="muted num">${pct(all.byMethod.cash, all.revenue)}%</span></li>
          <li><span>${t("pay.promptpay")}</span><b class="num">${money(all.byMethod.promptpay)}</b><span class="muted num">${pct(all.byMethod.promptpay, all.revenue)}%</span></li>
        </ul>
        <div class="split split--thin" aria-hidden="true">
          <i style="width:${pct(all.byMethod.cash, all.revenue)}%"></i><i class="split__ev" style="width:${pct(all.byMethod.promptpay, all.revenue)}%"></i>
        </div>
      </section>
    </div>

    <section class="card rep-chart">
      <h3>${t("rep.daily")}</h3>
      ${days.length ? `<div class="bars" role="img" aria-label="${t("rep.daily")}">
        ${days.slice(-14).map((d) => `
          <div class="bars__col" title="${esc(fmtDay(d.day, { day: "numeric", month: "short" }))}: ${money(d.store + d.event)}">
            <div class="bars__bar"><i style="height:${pct(d.store + d.event, maxDay)}%"></i></div>
            <span class="bars__lbl num">${fmtDay(d.day, { day: "numeric" })}</span>
          </div>`).join("")}
      </div>` : `<p class="muted">${t("rep.noSales")}</p>`}
    </section>

    <section class="card">
      <h3>${t("rep.daily")}</h3>
      ${days.length ? `
        <div class="table-wrap"><table>
          <thead><tr><th>${t("rep.day")}</th><th class="num col-opt">${t("rep.unitOrders")}</th><th class="num col-opt">${t("rep.store")}</th><th class="num col-opt">${t("rep.events")}</th><th>${t("rep.total")}</th></tr></thead>
          <tbody>
            ${days.map((d) => `
              <tr class="${d.count ? "" : "is-empty"}">
                <td>${fmtDay(d.day, { weekday: "short", day: "numeric", month: "short" })}</td>
                <td class="num col-opt">${d.count}</td>
                <td class="num col-opt">${money(d.store)}</td>
                <td class="num col-opt">${money(d.event)}</td>
                <td class="bar-cell"><div class="row-bar"><i style="width:${pct(d.store + d.event, maxDay)}%"></i></div><b class="num">${money(d.store + d.event)}</b></td>
              </tr>`).join("")}
          </tbody>
        </table></div>`
        : `<p class="muted">${t("rep.noSales")}</p>`}
    </section>

    <div class="grid-2">
      <section class="card">
        <h3>${t("rep.top")}</h3>
        ${topItems.length ? `<ol class="rank">
          ${topItems.map((i) => `
            <li>
              <div class="rank__top"><span>${esc(i.name)}</span><b class="num">${money(i.sum)}</b></div>
              <div class="row-bar"><i style="width:${pct(i.sum, maxItem)}%"></i></div>
              <div class="muted num">${t("rep.pieces", { n: i.qty })}</div>
            </li>`).join("")}
        </ol>` : `<p class="muted">${t("rep.noItems")}</p>`}
      </section>
      <section class="card">
        <h3>${t("rep.eventsTitle")}</h3>
        ${events.length ? `<div class="table-wrap"><table>
          <thead><tr><th>${t("rep.colEvent")}</th><th>${t("rep.colDate")}</th><th class="num col-opt">${t("rep.unitOrders")}</th><th class="num">${t("rep.colNet")}</th></tr></thead>
          <tbody>
            ${events.map(({ ev, sum }) => `
              <tr><td>${esc(ev.name)}<div class="muted">${esc(ev.place ?? "")}${ev.status === "open" ? " · " + t("event.statusOpen") : ""}</div></td>
              <td>${fmtDay(ev.date, { day: "numeric", month: "short" })}</td>
              <td class="num col-opt">${sum.count}</td><td class="num">${money(sum.revenue)}</td></tr>`).join("")}
          </tbody>
        </table></div>` : `<p class="muted">${t("rep.noEvents")}</p>`}
      </section>
    </div>

    <section class="card">
      <h3>${t("rep.refundsTitle")} ${refunds.length ? `<span class="count-pill">${refunds.length}</span>` : ""}</h3>
      ${refunds.length ? `<div class="table-wrap"><table>
        <thead><tr><th>${t("rep.colTime")}</th><th>${t("rep.colQueue")}</th><th class="num">${t("rep.colAmount")}</th><th>${t("rep.colReason")}</th><th>${t("rep.colBy")}</th></tr></thead>
        <tbody>
          ${refunds.map((o) => `
            <tr><td>${dt(o.refundedAt ?? o.createdAt)}</td><td>${fmtQueue(o.queue)}</td><td class="num">${money(o.total)}</td>
            <td>${esc(o.refundReason ?? "")}</td><td>${esc(o.refundBy ?? "")}</td></tr>`).join("")}
        </tbody>
      </table></div>` : `<p class="muted">${t("rep.noRefunds")}</p>`}
    </section>

    <details class="card">
      <summary><h3>${t("rep.logTitle")}</h3></summary>
      ${log.length ? `<div class="table-wrap"><table>
        <thead><tr><th>${t("rep.colTime")}</th><th>${t("rep.colWho")}</th><th>${t("rep.colAction")}</th><th>${t("rep.colDetail")}</th></tr></thead>
        <tbody>
          ${log.map((a) => `<tr><td>${dt(a.t)}</td><td>${esc(a.by)}</td><td>${esc(t("audit." + a.action))}</td><td>${esc(a.detail)}</td></tr>`).join("")}
        </tbody>
      </table></div>` : `<p class="muted">${t("rep.noLog")}</p>`}
    </details>
  `;

  $("#btnBack").onclick = () => {
    $("#reports").hidden = true;
    $("#app").hidden = false;
  };
  $$("[data-preset]", $("#reports")).forEach((b) => (b.onclick = () => {
    rep.preset = b.dataset.preset;
    renderReports();
  }));
  $("#repApply").onclick = () => {
    const f = $("#repFrom").value;
    const to2 = $("#repTo").value;
    if (!f || !to2) return toast(t("rep.pickBoth"));
    rep.preset = "custom";
    rep.from = f;
    rep.to = to2;
    renderReports();
  };
}

$("#btnReports").onclick = () => {
  if (!auth.can("viewReports")) return toast(t("perm.ownerOnly"));
  $("#app").hidden = true;
  $("#reports").hidden = false;
  renderReports();
};

/* ==========================================================
   BILLS & SALES — every bill in the range, searchable, filterable
   ========================================================== */
const bills = { q: "", filter: "all" };   // filter: all | cash | promptpay | refunded

function openBills() {
  $("#app").hidden = true;
  $("#reports").hidden = true;
  $("#bills").hidden = false;
  renderBills();
}

const orderTypeLabel = (o) => t("order." + (o.orderType ?? "dine"));

function billRows(inRange) {
  const q = bills.q.trim().toLowerCase();
  return inRange
    .filter((o) => o.status !== "unpaid")
    .filter((o) => {
      if (bills.filter === "all") return true;
      if (bills.filter === "refunded") return o.status === "refunded";
      return PAID.includes(o.status) && o.payMethod === bills.filter;
    })
    .filter((o) => !q || fmtQueue(o.queue).toLowerCase().includes(q) || o.lines.some((l) => l.name.toLowerCase().includes(q)))
    .sort((a, b) => b.createdAt - a.createdAt);
}

function renderBillRows(rows) {
  const tm = (ts) => new Date(ts).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
  $("#billRows").innerHTML = rows.length ? `<div class="table-wrap"><table>
    <thead><tr>
      <th>${t("bills.colTime")}</th><th>${t("bills.colQueue")}</th><th>${t("bills.colItems")}</th>
      <th class="col-opt">${t("bills.colType")}</th><th>${t("bills.colPay")}</th><th class="num">${t("bills.colTotal")}</th><th>${t("bills.colStatus")}</th>
    </tr></thead>
    <tbody>
      ${rows.map((o) => `
        <tr class="${o.status === "refunded" ? "is-empty" : ""}">
          <td class="num">${tm(o.createdAt)}</td>
          <td><b class="num">${fmtQueue(o.queue)}</b></td>
          <td>${esc(o.lines.map((l) => l.name + " ×" + l.qty).join(", "))}</td>
          <td class="col-opt">${esc(orderTypeLabel(o))}</td>
          <td>${o.payMethod === "promptpay" ? t("pay.promptpay") : o.payMethod === "cash" ? t("pay.cash") : "—"}</td>
          <td class="num">${money(o.total)}</td>
          <td><span class="status-pill status-pill--${o.status}">${esc(statusLabel(o.status))}</span></td>
        </tr>`).join("")}
    </tbody>
  </table></div>` : `<p class="muted bills-none">${t("bills.none")}</p>`;
}

function renderBills() {
  const { from, to } = activeRange();
  const start = dayStart(from);
  const end = dayStart(addDays(to, 1));
  const s = store.get();
  const inRange = s.orders.filter((o) => o.status !== "void" && o.createdAt >= start && o.createdAt < end);
  const sum = summarize(inRange);
  const rangeLabel = from === to
    ? fmtDay(from, { weekday: "long", day: "numeric", month: "long", year: "numeric" })
    : `${fmtDay(from, { day: "numeric", month: "short" })} – ${fmtDay(to)}`;
  const filters = [["all", "bills.all"], ["cash", "pay.cash"], ["promptpay", "pay.promptpay"], ["refunded", "bills.refunded"]];

  $("#bills").innerHTML = `
    <div class="rep-head">
      <button class="btn btn--ghost" id="billsBack">${t("bills.back")}</button>
      <div>
        <h1 class="rep-title">${t("bills.title")}</h1>
        <p class="rep-sub">${esc(rangeLabel)}</p>
      </div>
    </div>

    <div class="card rep-filter">
      <div class="seg" role="group" aria-label="${t("rep.rangeAria")}">
        ${PRESETS.map((p) => `<button type="button" data-bpreset="${p.id}" aria-pressed="${rep.preset === p.id}">${t("rep.p." + p.id)}</button>`).join("")}
      </div>
    </div>

    <div class="kpis">
      <div class="kpi kpi--hero">
        <div class="kpi__label">${t("bills.kBills")}</div>
        <div class="kpi__value num">${sum.count}</div>
      </div>
      <div class="kpi">
        <div class="kpi__label">${t("bills.kSales")}</div>
        <div class="kpi__value num">${money(sum.revenue)}</div>
      </div>
      <div class="kpi">
        <div class="kpi__label">${t("bills.kAvg")}</div>
        <div class="kpi__value num">${money(sum.avg)}</div>
      </div>
      <div class="kpi ${sum.refundCount ? "kpi--warn" : ""}">
        <div class="kpi__label">${t("bills.kRefund")}</div>
        <div class="kpi__value num">${sum.refundCount}</div>
        <div class="kpi__sub">${money(sum.refundTotal)}</div>
      </div>
    </div>

    <section class="card">
      <div class="bills-tools">
        <input class="field bills-search" id="billsSearch" type="search" value="${esc(bills.q)}" placeholder="${t("bills.search")}" />
        <div class="seg" role="group">
          ${filters.map(([id, key]) => `<button type="button" data-bfilter="${id}" aria-pressed="${bills.filter === id}">${t(key)}</button>`).join("")}
        </div>
      </div>
      <div id="billRows"></div>
    </section>
  `;

  renderBillRows(billRows(inRange));

  $("#billsBack").onclick = () => {
    $("#bills").hidden = true;
    $("#app").hidden = false;
  };
  $$("[data-bpreset]", $("#bills")).forEach((b) => (b.onclick = () => {
    rep.preset = b.dataset.bpreset;
    renderBills();
  }));
  $$("[data-bfilter]", $("#bills")).forEach((b) => (b.onclick = () => {
    bills.filter = b.dataset.bfilter;
    renderBills();
  }));
  // search re-renders only the rows so the input keeps focus while typing
  $("#billsSearch").oninput = (e) => {
    bills.q = e.target.value;
    const { from, to } = activeRange();
    const end = dayStart(addDays(to, 1));
    const inRange = store.get().orders.filter((o) => o.status !== "void" && o.createdAt >= dayStart(from) && o.createdAt < end);
    renderBillRows(billRows(inRange));
  };
}

$("#btnBills").onclick = () => openBills();

/* ==========================================================
   MENU MANAGER — add / edit / delete products (owner & admin)
   ========================================================== */
function currentMenu() { return store.get().menu ?? MENU; }

/* ==========================================================
   OVERVIEW — today at a glance (owner)
   ========================================================== */
function openOverview() {
  if (!auth.can("viewReports")) return toast(t("perm.ownerOnly"));
  ["#app", "#reports", "#bills", "#menuPage"].forEach((id) => ($(id).hidden = true));
  $("#overview").hidden = false;
  renderOverview();
}

function renderOverview() {
  const today = todayIso();
  const start = dayStart(today), end = dayStart(addDays(today, 1));
  const s = store.get();
  const todays = s.orders.filter((o) => o.status !== "void" && o.createdAt >= start && o.createdAt < end);
  const sum = summarize(todays);
  const soldCups = sum.items.reduce((n, i) => n + i.qty, 0);
  const pending = todays.filter((o) => o.status === "unpaid").length;
  const hidden = currentMenu().filter((m) => m.active === false).length;

  const hours = Array.from({ length: 15 }, (_, i) => i + 8);   // 08:00 – 22:00
  const hourly = hours.map((h) => ({
    h,
    n: sum.count ? todays.filter((o) => PAID.includes(o.status) && new Date(o.createdAt).getHours() === h).length : 0,
  }));
  const maxH = Math.max(1, ...hourly.map((x) => x.n));
  const top = sum.items.slice(0, 5);
  const maxTop = Math.max(1, ...top.map((i) => i.sum));
  const todo = [];
  if (pending) todo.push({ text: t("ov.todoPending", { n: pending }), go: "sell" });
  if (hidden) todo.push({ text: t("ov.todoHidden", { n: hidden }), go: "menu" });

  $("#overview").innerHTML = `
    <div class="rep-head">
      <button class="btn btn--ghost" id="ovBack">${t("bills.back")}</button>
      <div>
        <h1 class="rep-title">${t("ov.title")}</h1>
        <p class="rep-sub">${esc(fmtDay(today, { weekday: "long", day: "numeric", month: "long", year: "numeric" }))} · ${esc(SHOP.name)}</p>
      </div>
    </div>

    <div class="kpis">
      <div class="kpi kpi--hero">
        <div class="kpi__label">${t("ov.sold")}</div>
        <div class="kpi__value num">${soldCups} <small>${t("rep.cups")}</small></div>
        <div class="kpi__sub">${sum.count} ${t("ov.bills")}</div>
      </div>
      <div class="kpi">
        <div class="kpi__label">${t("ov.sales")}</div>
        <div class="kpi__value num">${money(sum.revenue)}</div>
        <div class="kpi__sub num">${t("ov.split", { cash: money(sum.byMethod.cash), qr: money(sum.byMethod.promptpay) })}</div>
      </div>
      <div class="kpi">
        <div class="kpi__label">${t("ov.avg")}</div>
        <div class="kpi__value num">${money(sum.avg)}</div>
      </div>
      <div class="kpi ${sum.refundCount ? "kpi--warn" : ""}">
        <div class="kpi__label">${t("ov.cancel")}</div>
        <div class="kpi__value num">${sum.refundCount}</div>
        <div class="kpi__sub num">${money(sum.refundTotal)}</div>
      </div>
    </div>

    <div class="grid-2">
      <section class="card">
        <h3>${t("ov.byHour")}</h3>
        ${sum.count ? `<div class="bars bars--hour" role="img" aria-label="${t("ov.byHour")}">
          ${hourly.map((x) => `<div class="bars__col" title="${String(x.h).padStart(2, "0")}:00 — ${x.n}">
            <div class="bars__bar"><i style="height:${pct(x.n, maxH)}%"></i></div>
            <span class="bars__lbl num">${x.h}</span></div>`).join("")}
        </div>` : `<p class="muted">${t("ov.noSales")}</p>`}
      </section>
      <section class="card">
        <h3>${t("ov.top")}</h3>
        ${top.length ? `<ol class="rank">
          ${top.map((i) => `<li>
            <div class="rank__top"><span>${esc(i.name)}</span><b class="num">${money(i.sum)}</b></div>
            <div class="row-bar"><i style="width:${pct(i.sum, maxTop)}%"></i></div>
            <div class="muted num">${t("rep.pieces", { n: i.qty })}</div></li>`).join("")}
        </ol>` : `<p class="muted">${t("ov.noSales")}</p>`}
      </section>
    </div>

    <section class="card">
      <h3>${t("ov.todo")}</h3>
      ${todo.length ? `<ul class="todo">
        ${todo.map((x) => `<li><button type="button" class="todo__btn" data-go="${x.go}"><span>${esc(x.text)}</span><span aria-hidden="true">›</span></button></li>`).join("")}
      </ul>` : `<p class="muted">${t("ov.allDone")}</p>`}
    </section>
  `;

  $("#ovBack").onclick = () => {
    $("#overview").hidden = true;
    $("#app").hidden = false;
  };
  $$("[data-go]", $("#overview")).forEach((b) => (b.onclick = () => {
    if (b.dataset.go === "menu") return openMenuPage();
    $("#overview").hidden = true;
    $("#app").hidden = false;
  }));
}

$("#btnOverview").onclick = () => openOverview();

/* ==========================================================
   MENU FORM HELPERS — "เย็น +5, ร้อน" and "นมสด:200, กาแฟ:18"
   ========================================================== */
function parseOptions(str) {
  const options = [];
  const optionPrices = {};
  str.split(",").map((s) => s.trim()).filter(Boolean).forEach((tok) => {
    const m = tok.match(/^(.*?)\s*\+\s*(\d+)$/);
    const name = m ? m[1].trim() : tok;
    if (!name) return;
    options.push(name);
    if (m && Number(m[2]) > 0) optionPrices[name] = Number(m[2]);
  });
  return { options, optionPrices };
}
const optionsText = (v) => (v.options ?? []).map((o) => (optDelta(v, o) ? `${o} +${optDelta(v, o)}` : o)).join(", ");

const findStockByName = (name) => {
  const k = name.trim().toLowerCase();
  return store.get().stock.find((x) => x.name.trim().toLowerCase() === k);
};
const stockUseText = (v) => Object.entries(v.stockUse ?? {})
  .map(([sid, amt]) => `${store.get().stock.find((x) => x.id === sid)?.name ?? "?"}:${amt}`).join(", ");

/* returns { stockId: amount } or null (and shows the error in the form) */
function parseStockUse(str, m) {
  const out = {};
  const toks = str.split(",").map((s) => s.trim()).filter(Boolean);
  for (const tok of toks) {
    const mm = tok.match(/^(.+?)\s*:\s*(\d+(?:\.\d+)?)$/);
    const it = mm && findStockByName(mm[1]);
    if (!mm || !it) {
      $("#itemErr", m).textContent = mm ? t("mgr.errStock", { name: mm[1].trim() }) : t("mgr.errStockFormat");
      return null;
    }
    out[it.id] = Number(mm[2]);
  }
  return out;
}

/* ==========================================================
   STOCK (ของในแก้ว) — owner
   ========================================================== */
const ALL_PAGES = ["#app", "#reports", "#bills", "#menuPage", "#overview", "#stockPage", "#customersPage"];
function showOnly(id) { ALL_PAGES.forEach((p) => ($(p).hidden = p !== id)); }
const isLow = (it) => it.qty <= (it.lowAt ?? 0);

function openStockPage() {
  if (!auth.can("viewReports")) return toast(t("perm.ownerOnly"));
  showOnly("#stockPage");
  renderStockPage();
}

function renderStockPage() {
  const list = store.get().stock;
  const low = list.filter(isLow).length;
  $("#stockPage").innerHTML = `
    <div class="rep-head">
      <button class="btn btn--ghost" id="stockBack">${t("bills.back")}</button>
      <div>
        <h1 class="rep-title">${t("stock.title")}</h1>
        <p class="rep-sub">${esc(t("stock.sub", { n: list.length, l: low }))}</p>
      </div>
      <button class="btn btn--brand" id="stockAdd" style="margin-left:auto">${t("stock.add")}</button>
    </div>
    <section class="card menu-list">
      ${list.length ? list.map((it) => `
        <div class="mrow ${isLow(it) ? "is-low" : ""}">
          <span class="mrow__emoji" aria-hidden="true">📦</span>
          <div class="mrow__main">
            <div class="mrow__name">${esc(it.name)} ${isLow(it) ? `<span class="mrow__tag mrow__tag--warn">${t("stock.low")}</span>` : ""}</div>
            <div class="mrow__meta num">${t("stock.lowAtMeta", { n: it.lowAt ?? 0, unit: esc(it.unit ?? "") })}</div>
          </div>
          <span class="mrow__price num">${it.qty} ${esc(it.unit ?? "")}</span>
          <button class="btn btn--ghost mrow__edit" type="button" data-recv="${it.id}">${t("stock.receive")}</button>
          <button class="btn btn--ghost mrow__edit" type="button" data-sedit="${it.id}">${t("mgr.edit")}</button>
        </div>`).join("") : `<p class="muted bills-none">${t("stock.none")}</p>`}
    </section>`;

  $("#stockBack").onclick = () => showOnly("#app");
  $("#stockAdd").onclick = () => openStockForm(null);
  $$("[data-recv]", $("#stockPage")).forEach((b) => (b.onclick = () => openReceive(list.find((x) => x.id === b.dataset.recv))));
  $$("[data-sedit]", $("#stockPage")).forEach((b) => (b.onclick = () => openStockForm(list.find((x) => x.id === b.dataset.sedit))));
}

function openStockForm(item) {
  const v = item ?? { name: "", unit: "", qty: 0, lowAt: 0 };
  openModal(`
    <form class="sheet" id="stockForm">
      <h2 style="margin:0">${t(item ? "stock.editTitle" : "stock.newTitle")}</h2>
      <label>${t("stock.name")}<input class="field" name="name" required value="${esc(v.name)}" /></label>
      <label>${t("stock.unit")}<input class="field" name="unit" value="${esc(v.unit ?? "")}" /></label>
      <label>${t("stock.qty")}<input class="field num" name="qty" inputmode="decimal" value="${v.qty ?? 0}" /></label>
      <label>${t("stock.lowAt")}<input class="field num" name="lowAt" inputmode="decimal" value="${v.lowAt ?? 0}" /></label>
      <div class="error" id="stockErr"></div>
      <div class="pay-row">
        ${item ? `<button type="button" class="btn btn--ghost" id="stockDel" style="color:var(--danger)">${t("stock.delete")}</button>` : `<button type="button" class="btn btn--ghost" data-close>${t("common.cancel")}</button>`}
        <button class="btn btn--brand" type="submit">${t("stock.save")}</button>
      </div>
    </form>`, {
    onMount(m) {
      $("#stockForm", m).onsubmit = (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        const name = String(f.get("name") ?? "").trim();
        const qty = Number(f.get("qty"));
        const lowAt = Number(f.get("lowAt"));
        if (!name) return ($("#stockErr", m).textContent = t("mgr.errName"));
        if (!Number.isFinite(qty) || qty < 0 || !Number.isFinite(lowAt) || lowAt < 0) return ($("#stockErr", m).textContent = t("mgr.errPrice"));
        store.upsertStock({ id: v.id ?? "s" + Date.now().toString(36), name, unit: String(f.get("unit") ?? "").trim(), qty, lowAt }, auth.actor());
        closeModal();
        renderStockPage();
      };
      const del = $("#stockDel", m);
      if (del) del.onclick = () => {
        store.deleteStock(v.id, auth.actor());
        closeModal();
        renderStockPage();
      };
    },
  });
}

function openReceive(item) {
  openModal(`
    <form class="sheet" id="recvForm">
      <h2 style="margin:0">${t("stock.recvTitle", { name: esc(item.name) })}</h2>
      <label>${t("stock.amount")} (${esc(item.unit ?? "")})<input class="field num" name="amount" inputmode="decimal" autofocus /></label>
      <div class="error" id="recvErr"></div>
      <div class="pay-row">
        <button type="button" class="btn btn--ghost" data-close>${t("common.cancel")}</button>
        <button class="btn btn--brand" type="submit">${t("stock.save")}</button>
      </div>
    </form>`, {
    onMount(m) {
      $("#recvForm", m).onsubmit = (e) => {
        e.preventDefault();
        const amt = Number(new FormData(e.target).get("amount"));
        if (!(amt > 0)) return ($("#recvErr", m).textContent = t("stock.errAmount"));
        store.receiveStock(item.id, amt, auth.actor());
        closeModal();
        renderStockPage();
      };
    },
  });
}

/* ==========================================================
   CUSTOMERS & STAMPS (ลูกค้า) — owner
   ========================================================== */
function openCustomersPage() {
  if (!auth.can("viewReports")) return toast(t("perm.ownerOnly"));
  showOnly("#customersPage");
  renderCustomersPage();
}

function renderCustomersPage() {
  const { rewardAt, perCup } = STAMP_RULE;
  const list = Object.values(store.get().customers).sort((a, b) => b.stamps - a.stamps || b.visits - a.visits);
  const ready = list.filter((c) => c.stamps >= rewardAt).length;
  $("#customersPage").innerHTML = `
    <div class="rep-head">
      <button class="btn btn--ghost" id="custBack">${t("bills.back")}</button>
      <div>
        <h1 class="rep-title">${t("cust.title")}</h1>
        <p class="rep-sub">${esc(t("cust.sub", { n: list.length, r: ready }))}</p>
      </div>
    </div>
    <p class="muted" style="margin:-8px 0 16px">${esc(t("cust.rule", { per: perCup, max: rewardAt }))}</p>
    <section class="card menu-list">
      ${list.length ? list.map((c) => `
        <div class="mrow">
          <span class="mrow__emoji" aria-hidden="true">👤</span>
          <div class="mrow__main">
            <div class="mrow__name num">${esc(c.phone)}</div>
            <div class="mrow__meta">${esc(t("cust.visits", { n: c.visits }))}</div>
          </div>
          <div class="stamp-dots" aria-label="${c.stamps}/${rewardAt}">
            ${Array.from({ length: rewardAt }, (_, i) => `<i class="${i < c.stamps ? "on" : ""}"></i>`).join("")}
            <span class="num">${c.stamps}/${rewardAt}</span>
          </div>
          <button class="btn ${c.stamps >= rewardAt ? "btn--brand" : "btn--ghost"} mrow__edit" type="button" data-redeem="${esc(c.phone)}" ${c.stamps >= rewardAt ? "" : "disabled"}>${t("cust.redeem")}</button>
        </div>`).join("") : `<p class="muted bills-none">${t("cust.none")}</p>`}
    </section>`;

  $("#custBack").onclick = () => showOnly("#app");
  $$("[data-redeem]", $("#customersPage")).forEach((b) => (b.onclick = () => {
    store.redeemReward(b.dataset.redeem, auth.actor());
    toast(t("cust.redeemed"));
    renderCustomersPage();
  }));
}

$("#btnStock").onclick = () => openStockPage();
$("#btnCustomers").onclick = () => openCustomersPage();

/* phone field on the bill: digits only, shows the stamp preview */
$("#custPhone").oninput = (e) => {
  ui.customerPhone = e.target.value.replace(/\D/g, "");
  e.target.value = ui.customerPhone;
  renderCart();
};

function renderStampPreview() {
  const el = $("#custStamp");
  if (!el) return;
  const { rewardAt, perCup } = STAMP_RULE;
  if (ui.customerPhone.length < 9 || !ui.cart.length) { el.textContent = ""; return; }
  const have = store.get().customers[ui.customerPhone]?.stamps ?? 0;
  const add = cartCount() * perCup;
  el.textContent = t("cust.stampNow", { have, max: rewardAt, add });
}

/* Product list page: category filter, on/off sale switch, edit */
const menuPage = { cat: "all" };

function openMenuPage() {
  if (!auth.can("editMenu")) return toast(t("perm.denied"));
  $("#app").hidden = true;
  $("#reports").hidden = true;
  $("#bills").hidden = true;
  $("#menuPage").hidden = false;
  renderMenuPage();
}

function afterMenuChange() {
  closeModal();
  if (!$("#menuPage").hidden) renderMenuPage();
}

function renderMenuPage() {
  const list = currentMenu();
  const onCount = list.filter((m) => m.active !== false).length;
  const shown = list.filter((m) => menuPage.cat === "all" || m.cat === menuPage.cat);
  const chips = [{ id: "all", label: t("menuPage.all"), n: list.length }]
    .concat(CATEGORIES.map((c) => ({ id: c.id, label: catLabel(c), n: list.filter((m) => m.cat === c.id).length })));

  $("#menuPage").innerHTML = `
    <div class="rep-head">
      <button class="btn btn--ghost" id="menuBack">${t("bills.back")}</button>
      <div>
        <h1 class="rep-title">${t("nav.menu")}</h1>
        <p class="rep-sub">${esc(t("menuPage.sub", { n: list.length, m: onCount }))}</p>
      </div>
      <button class="btn btn--brand" id="menuAdd" style="margin-left:auto">${t("mgr.add")}</button>
    </div>

    <div class="seg seg--chips" role="group">
      ${chips.map((c) => `<button type="button" data-mcat="${c.id}" aria-pressed="${menuPage.cat === c.id}">${esc(c.label)} <span class="num">${c.n}</span></button>`).join("")}
    </div>

    <section class="card menu-list">
      ${shown.length ? shown.map((m) => `
        <div class="mrow ${m.active === false ? "is-off" : ""}">
          <span class="mrow__emoji" aria-hidden="true">${esc(m.emoji ?? "")}</span>
          <div class="mrow__main">
            <div class="mrow__name">${esc(itemName(m))} ${m.badge ? `<span class="mrow__tag">${esc(pickField(m, "badge"))}</span>` : ""}</div>
            <div class="mrow__meta">${esc(catLabel(CATEGORIES.find((c) => c.id === m.cat) ?? { label: "" }))}${m.options?.length ? " · " + esc(m.options.map(optionLabel).join(" · ")) : ""}</div>
          </div>
          <span class="mrow__price num">${money(m.price)}</span>
          <button class="switch ${m.active !== false ? "is-on" : ""}" type="button" role="switch"
            aria-checked="${m.active !== false}" aria-label="${t("menuPage.toggleAria")}" data-toggle="${m.id}"><i></i></button>
          <button class="btn btn--ghost mrow__edit" type="button" data-edit="${m.id}">${t("mgr.edit")}</button>
        </div>`).join("") : `<p class="muted bills-none">${t("menuPage.empty")}</p>`}
    </section>
  `;

  $("#menuBack").onclick = () => {
    $("#menuPage").hidden = true;
    $("#app").hidden = false;
  };
  $("#menuAdd").onclick = () => openItemForm(null);
  $$("[data-mcat]", $("#menuPage")).forEach((b) => (b.onclick = () => {
    menuPage.cat = b.dataset.mcat;
    renderMenuPage();
  }));
  $$("[data-toggle]", $("#menuPage")).forEach((b) => (b.onclick = () => {
    const item = currentMenu().find((x) => x.id === b.dataset.toggle);
    if (!item) return;
    store.upsertMenuItem({ ...item, active: item.active === false }, auth.actor());
    renderMenuPage();
    renderAll();
  }));
  $$("[data-edit]", $("#menuPage")).forEach((b) => (b.onclick = () => {
    const item = currentMenu().find((x) => x.id === b.dataset.edit);
    if (item) openItemForm(item);
  }));
}

function openItemForm(item) {
  if (!auth.can("editMenu")) return toast(t("perm.denied"));
  const isNew = !item;
  const v = item ?? { id: null, cat: CATEGORIES[0].id, name: "", name_en: "", name_it: "", price: "", emoji: "", options: [], badge: "", active: true };
  openModal(`
    <form class="sheet sheet--wide" id="itemForm" autocomplete="off">
      <h2 style="margin:0">${isNew ? t("mgr.newTitle") : t("mgr.editTitle")}</h2>
      <div class="form-grid">
        <label class="span-2">${t("mgr.name")}
          <input class="field" name="name" required maxlength="60" value="${esc(v.name)}" placeholder="${t("mgr.namePh")}" />
        </label>
        <label>${t("mgr.nameEn")}
          <input class="field" name="name_en" maxlength="60" value="${esc(v.name_en ?? "")}" />
        </label>
        <label>${t("mgr.nameIt")}
          <input class="field" name="name_it" maxlength="60" value="${esc(v.name_it ?? "")}" />
        </label>
        <label>${t("mgr.cat")}
          <select class="field" name="cat">
            ${CATEGORIES.map((c) => `<option value="${c.id}" ${c.id === v.cat ? "selected" : ""}>${esc(catLabel(c))}</option>`).join("")}
          </select>
        </label>
        <label>${t("mgr.price")}
          <input class="field num" name="price" type="number" inputmode="numeric" min="0" step="1" required value="${v.price}" />
        </label>
        <label>${t("mgr.emoji")}
          <input class="field" name="emoji" maxlength="4" value="${esc(v.emoji ?? "")}" placeholder="☕" />
        </label>
        <label>${t("mgr.badge")}
          <input class="field" name="badge" maxlength="20" value="${esc(v.badge ?? "")}" placeholder="${t("mgr.badgePh")}" />
        </label>
        <label class="span-2">${t("mgr.options")}
          <input class="field" name="options" value="${esc(optionsText(v))}" placeholder="${t("mgr.optionsPh")}" />
        </label>
        <label class="span-2">${t("mgr.stockUse")}
          <input class="field" name="stockUse" value="${esc(stockUseText(v))}" placeholder="${t("mgr.stockUsePh")}" />
        </label>
        <label class="check span-2">
          <input type="checkbox" name="active" ${v.active !== false ? "checked" : ""} /> ${t("mgr.active")}
        </label>
      </div>
      <div class="error" id="itemErr"></div>
      <div class="pay-row">
        <button type="button" class="btn btn--ghost" data-close>${t("common.cancel")}</button>
        <button class="btn btn--brand" type="submit">${t("mgr.save")}</button>
      </div>
      ${isNew ? "" : `<button type="button" class="btn btn--ghost btn--block" id="itemDelete" style="color:var(--danger)">${t("mgr.delete")}</button>`}
    </form>`, {
    onMount(m) {
      const form = m.querySelector("#itemForm");
      m.querySelector("[data-close]").onclick = () => closeModal();
      form.onsubmit = (e) => {
        e.preventDefault();
        const f = new FormData(form);
        const name = String(f.get("name") ?? "").trim();
        const price = Number(f.get("price"));
        if (!name) return ($("#itemErr", m).textContent = t("mgr.errName"));
        if (!Number.isInteger(price) || price < 0) return ($("#itemErr", m).textContent = t("mgr.errPrice"));
        const saved = {
          id: v.id ?? "p" + Date.now().toString(36),
          cat: String(f.get("cat")),
          name,
          name_en: String(f.get("name_en") ?? "").trim() || undefined,
          name_it: String(f.get("name_it") ?? "").trim() || undefined,
          price,
          emoji: String(f.get("emoji") ?? "").trim() || "🍽",
          badge: String(f.get("badge") ?? "").trim() || undefined,
          ...parseOptions(String(f.get("options") ?? "")),
          stockUse: parseStockUse(String(f.get("stockUse") ?? ""), m),
          active: f.get("active") === "on",
        };
        if (saved.stockUse === null) return;   // parseStockUse already showed the error
        store.upsertMenuItem(saved, auth.actor());
        toast(isNew ? t("mgr.added") : t("mgr.saved"));
        afterMenuChange();
        renderAll();
      };
      const del = m.querySelector("#itemDelete");
      if (del) del.onclick = () => {
        openModal(`
          <div class="sheet">
            <h2 style="margin:0">${t("mgr.delTitle", { name: esc(v.name) })}</h2>
            <p style="color:var(--ink-500);margin:0">${t("mgr.delNote")}</p>
            <div class="pay-row">
              <button class="btn btn--ghost" data-close>${t("common.cancel")}</button>
              <button class="btn btn--brand" id="confirmDel" style="background:var(--danger)">${t("mgr.delGo")}</button>
            </div>
          </div>`, {
          onMount(c) {
            c.querySelector("[data-close]").onclick = () => openItemForm(item);
            c.querySelector("#confirmDel").onclick = () => {
              store.deleteMenuItem(v.id, auth.actor());
              toast(t("mgr.deleted"));
              afterMenuChange();
              renderAll();
            };
          },
        });
      };
    },
  });
}

/* ==========================================================
   RENDER + BOOT
   ========================================================== */
function renderAll() {
  if ($("#app").hidden) return;
  renderScope();
  renderCategories();
  renderMenu();
  renderCart();
}

store.subscribe(() => {
  if (!$("#stockPage").hidden) renderStockPage();
  if (!$("#customersPage").hidden) renderCustomersPage();
  if (!$("#overview").hidden) renderOverview();
  if (!$("#app").hidden) renderAll();
  if (!$("#reports").hidden) renderReports();
  if (!$("#menuPage").hidden) renderMenuPage();
});

/* Language switch: re-render every visible screen in the new language */
onLangChange(() => {
  closeModal();
  applyRoleVisibility();
  if (!$("#app").hidden) renderAll();
  if (!$("#reports").hidden) renderReports();
  if (!$("#menuPage").hidden) renderMenuPage();
});

applyI18n();
bindLangButtons();
$("#lockScreen").hidden = false;
initLock({ onUnlock: () => showApp() });

/* connection badge (MVP: offline/online only) */
const dot = document.createElement("span");
dot.className = "status-dot";
const setNet = (online) => {
  dot.dataset.state = online ? "online" : "offline";
  dot.textContent = t(online ? "net.online" : "net.offline");
};
setNet(navigator.onLine);
$("#userLine").parentElement.appendChild(dot);
window.addEventListener("online", () => setNet(true));
window.addEventListener("offline", () => setNet(false));
onLangChange(() => setNet(navigator.onLine));
