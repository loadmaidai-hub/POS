/* ==========================================================
   POS — main screen controller (sell, queue, pay, reports)
   ========================================================== */

import { SHOP, CATEGORIES, MENU, fmtQueue } from "./config.js";
import { auth } from "./auth.js";
import { store, dayRange } from "./store.js";
import { promptPayPayload } from "./promptpay.js";
import { initLock } from "./lock.js";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const money = (n) => "฿" + Number(n).toLocaleString(SHOP.locale, { maximumFractionDigits: 0 });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ---------- ui state (not persisted) ---------- */
const ui = {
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
  $("#userLine").textContent = `${auth.user?.name ?? ""} · ${auth.user?.role === "owner" ? "เจ้าของ" : "พนักงาน"}`;
  $("#shopName").textContent = SHOP.name;
}

$("#btnLock").onclick = () => auth.lock();
$("#btnMenuAdmin").onclick = () => openMenuManager();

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
        else toast("ยังไม่มีงานที่เปิดอยู่ — ขอให้เปิดงานก่อนเริ่มขาย");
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
  if (!auth.can("manageEvents")) return toast("สิทธิ์ของคุณไม่รองรับการทำรายการนี้");
  const today = new Date().toISOString().slice(0, 10);
  openModal(`
    <form class="sheet" id="evForm">
      <h2>สร้างงานใหม่</h2>
      <input class="field" name="name" placeholder="ชื่องาน เช่น ตลาดนัดเซ็นทรัล" required />
      <input class="field" name="place" placeholder="สถานที่" />
      <input class="field" name="date" type="date" value="${today}" required />
      <div class="pay-row">
        <button type="button" class="btn btn--ghost" data-close>ยกเลิก</button>
        <button class="btn btn--brand" type="submit">เปิดงาน</button>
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
        toast("เปิดงานแล้ว");
      };
    },
  });
};

$("#btnCloseEvent").onclick = () => {
  const ev = currentEvent();
  if (!ev) return;
  openModal(`
    <div class="sheet">
      <h2>ปิดงาน “${esc(ev.name)}”?</h2>
      <p style="color:var(--ink-500);margin:0">หลังปิดงาน ยอดขายจะไม่รับออเดอร์ใหม่ แต่ยังดูรายงานได้</p>
      <div class="pay-row">
        <button class="btn btn--ghost" data-close>ยกเลิก</button>
        <button class="btn btn--brand" id="confirmClose">ยืนยันปิดงาน</button>
      </div>
    </div>`, {
    onMount(m) {
      m.querySelector("[data-close]").onclick = closeModal;
      m.querySelector("#confirmClose").onclick = () => {
        store.closeEvent(ev.id, auth.actor());
        store.setScope("store", auth.actor());
        closeModal();
        renderAll();
        toast("ปิดงานแล้ว");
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
  $("#eventChip").textContent = isEvent ? `อีเว้นต์: ${currentEvent()?.name ?? "—"}` : "ขายหน้าร้าน";
  $("#eventBar").hidden = !isEvent;
}

/* ==========================================================
   MENU
   ========================================================== */
function renderCategories() {
  $("#categories").innerHTML = CATEGORIES.map(
    (c) => `<button data-cat="${c.id}" aria-pressed="${c.id === ui.category}">${esc(c.label)}</button>`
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
        ${m.badge ? `<span class="item__badge">${esc(m.badge)}</span>` : ""}
        <span class="item__name">${esc(m.name)}</span>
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

function openOptions(item) {
  openModal(`
    <div class="sheet">
      <h2>${esc(item.name)}</h2>
      <div style="display:grid;gap:12px">
        ${item.options.map((o) => `<button class="btn btn--ghost btn--block" data-opt="${esc(o)}">${esc(o)}</button>`).join("")}
      </div>
    </div>`, {
    onMount(m) {
      $$("[data-opt]", m).forEach((b) => (b.onclick = () => { addToCart(item, b.dataset.opt); closeModal(); }));
    },
  });
}

/* ==========================================================
   CART
   ========================================================== */
function addToCart(item, option) {
  const key = item.id + "|" + (option ?? "");
  const line = ui.cart.find((l) => l.key === key);
  if (line) line.qty += 1;
  else ui.cart.push({ key, id: item.id, name: item.name, price: item.price, qty: 1, option });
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
  const lines = $("#cartLines");
  if (!ui.cart.length) {
    lines.innerHTML = `<div class="empty"><div><div style="font-size:40px">🛒</div><p>แตะเมนูเพื่อเพิ่มลงตะกร้า</p></div></div>`;
  } else {
    lines.innerHTML = ui.cart
      .map(
        (l) => `
        <div class="line">
          <div>
            <div class="line__name">${esc(l.name)}</div>
            ${l.option ? `<div class="line__note">${esc(l.option)}</div>` : ""}
            <div class="qty">
              <button data-d="-1" data-key="${esc(l.key)}" aria-label="ลด">−</button>
              <span class="num">${l.qty}</span>
              <button data-d="1" data-key="${esc(l.key)}" aria-label="เพิ่ม">+</button>
            </div>
          </div>
          <div class="num" style="font-weight:800">${money(l.price * l.qty)}</div>
        </div>`
      )
      .join("");
  }
  const total = cartTotal();
  $("#cartTotal").textContent = money(total);
  $("#handleTotal").textContent = money(total);
  $("#handleCount").textContent = `ตะกร้า (${cartCount()})`;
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
      <h2>ล้างตะกร้า?</h2>
      <p class="muted" style="margin:0">จะลบ ${n} รายการออกจากตะกร้า ยอดรวม ${money(cartTotal())}</p>
      <div class="pay-row">
        <button class="btn btn--ghost" data-close>ยกเลิก</button>
        <button class="btn btn--brand" id="confirmClear" style="background:var(--danger)">ล้างเลย</button>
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
  const orderLines = ui.cart.map((l) => ({ name: l.name, option: l.option, price: l.price, qty: l.qty }));
  const total = cartTotal();
  const v = store.get().version;
  const ok = store.placeOrder({ lines: orderLines, total }, auth.actor());
  if (!ok) { toast("ข้อมูลเปลี่ยนจากเครื่องอื่น กำลังโหลดใหม่"); return null; }
  const s = store.get();
  const order = s.orders.filter((o) => o.scope === scope).at(-1);
  return order;
}

$("#btnPayCash").onclick = () => {
  const order = createOrder();
  if (!order) return;
  openModal(`
    <div class="sheet">
      <h2>เงินสด · คิว ${fmtQueue(order.queue)}</h2>
      <div class="totals"><span class="totals__label">ยอดที่ต้องเก็บ</span><span class="totals__value num">${money(order.total)}</span></div>
      <label style="display:grid;gap:6px">
        <span class="line__note">รับเงินมา</span>
        <input class="field num" id="cashIn" inputmode="numeric" placeholder="${order.total}" />
      </label>
      <div class="totals"><span class="totals__label">เงินทอน</span><span class="totals__value num" id="change">฿0</span></div>
      <div class="pay-row">
        <button class="btn btn--ghost" data-close>ยกเลิก</button>
        <button class="btn btn--brand" id="cashOk" disabled>ยืนยันรับเงิน</button>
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
        toast(`รับเงินแล้ว คิว ${fmtQueue(order.queue)}`);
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
      <h2>สแกนจ่าย · คิว ${fmtQueue(order.queue)}</h2>
      <div class="qr-box"><div id="qrHost"></div>
        <div class="num" style="font-size:var(--fs-xl);font-weight:800;color:#1d1f24">${money(order.total)}</div>
      </div>
      <p style="margin:0;color:var(--ink-500);text-align:center">สแกนด้วยแอปธนาคารใดก็ได้ — เช็กยอดเข้าแล้วกดยืนยัน</p>
      <div class="pay-row">
        <button class="btn btn--ghost" data-close>ยังไม่จ่าย (ยกเลิก)</button>
        <button class="btn btn--brand" id="qrOk">ได้รับเงินแล้ว</button>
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
        host.innerHTML = `<p style="color:#d64545">โหลดตัวสร้าง QR ไม่สำเร็จ</p>`;
      }
      m.querySelector("[data-close]").onclick = () => {
        store.voidOrder(order.id, auth.actor(), "ไม่ได้ชำระ");
        closeModal();
        renderAll();
      };
      $("#qrOk", m).onclick = () => {
        store.markPaid(order.id, "promptpay", auth.actor());
        ui.cart = [];
        closeModal();
        renderAll();
        toast(`บันทึกการชำระแล้ว คิว ${fmtQueue(order.queue)}`);
      };
    },
  });
};

/* ==========================================================
   TODAY'S QUEUE — kitchen/counter status buttons
   ========================================================== */
const STATUS_LABEL = { unpaid: "รอชำระ", paid: "ชำระแล้ว", making: "กำลังทำ", ready: "พร้อมรับ", served: "รับแล้ว", void: "ยกเลิก", refunded: "คืนเงินแล้ว" };
const NEXT = { paid: "making", making: "ready", ready: "served" };

/* Reasons are fixed choices so the report stays readable. "อื่นๆ" asks for text. */
const VOID_REASONS = ["ลูกค้าไม่จ่าย / ยกเลิกเอง", "กดรายการผิด", "อื่นๆ"];
const REFUND_REASONS = ["ลูกค้าเปลี่ยนใจ", "สินค้ามีปัญหา / ไม่พร้อม", "ยอดชำระผิด / ชำระซ้ำ", "กดรายการผิด", "อื่นๆ"];

/* Ask for a reason, then cancel an unpaid order or refund a paid one */
function openCancelDialog(order, mode) {
  const reasons = mode === "refund" ? REFUND_REASONS : VOID_REASONS;
  const title = mode === "refund" ? `คืนเงิน · คิว ${fmtQueue(order.queue)}` : `ยกเลิกออเดอร์ · คิว ${fmtQueue(order.queue)}`;
  const note = mode === "refund"
    ? `จะคืนเงิน ${money(order.total)} ออเดอร์นี้จะหายจากยอดขาย และบันทึกในประวัติ`
    : `ออเดอร์นี้ยังไม่ได้รับเงิน ยกเลิกได้โดยไม่กระทบยอดขาย`;
  openModal(`
    <form class="sheet" id="cancelForm">
      <h2 style="margin:0">${title}</h2>
      <p class="muted" style="margin:0">${note}</p>
      <div class="reason-list" role="radiogroup" aria-label="เหตุผล">
        ${reasons.map((r, i) => `
          <label class="reason">
            <input type="radio" name="reason" value="${esc(r)}" ${i === 0 ? "checked" : ""} />
            <span>${esc(r)}</span>
          </label>`).join("")}
      </div>
      <input class="field" id="reasonOther" placeholder="ระบุเหตุผล" maxlength="80" hidden />
      <div class="error" id="cancelErr"></div>
      <div class="pay-row">
        <button type="button" class="btn btn--ghost" data-close>ไม่ทำแล้ว</button>
        <button class="btn btn--brand" type="submit" style="background:var(--danger)">${mode === "refund" ? "ยืนยันคืนเงิน" : "ยืนยันยกเลิก"}</button>
      </div>
    </form>`, {
    onMount(m) {
      const form = m.querySelector("#cancelForm");
      const other = m.querySelector("#reasonOther");
      const syncOther = () => {
        const isOther = form.querySelector('input[name="reason"]:checked').value === "อื่นๆ";
        other.hidden = !isOther;
        if (isOther) other.focus();
      };
      form.querySelectorAll('input[name="reason"]').forEach((r) => (r.onchange = syncOther));
      m.querySelector("[data-close]").onclick = () => openQueueModal();
      form.onsubmit = (e) => {
        e.preventDefault();
        let reason = form.querySelector('input[name="reason"]:checked').value;
        if (reason === "อื่นๆ") {
          reason = other.value.trim();
          if (!reason) return ($("#cancelErr", m).textContent = "กรุณาระบุเหตุผล");
        }
        const ok = mode === "refund"
          ? store.refundOrder(order.id, auth.actor(), reason)
          : store.voidOrder(order.id, auth.actor(), reason);
        if (!ok) { toast("ข้อมูลเปลี่ยนจากเครื่องอื่น กรุณาลองใหม่"); return; }
        closeModal();
        renderAll();
        toast(mode === "refund" ? `คืนเงินคิว ${fmtQueue(order.queue)} แล้ว` : `ยกเลิกคิว ${fmtQueue(order.queue)} แล้ว`);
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
  openModal(`
    <div class="sheet sheet--wide" style="max-height:82dvh;overflow:auto">
      <h2 style="margin:0">คิววันนี้</h2>
      <div style="display:grid;gap:10px">
        ${list.length ? list.map((o) => `
          <div class="line queue-row">
            <div>
              <div class="line__name">คิว ${fmtQueue(o.queue)} · ${money(o.total)}</div>
              <div class="line__note">${esc(STATUS_LABEL[o.status] ?? o.status)}${o.payMethod ? " · " + (o.payMethod === "cash" ? "เงินสด" : "PromptPay") : ""}${o.refundReason || o.voidReason ? " · " + esc(o.refundReason || o.voidReason) : ""}</div>
            </div>
            <div class="queue-row__actions">
              ${o.status === "unpaid" ? `<button class="btn btn--brand" data-pay="${o.id}">รับเงิน</button>` : ""}
              ${o.status === "unpaid" && auth.can("voidUnpaid") ? `<button class="btn btn--ghost" data-void="${o.id}">ยกเลิก</button>` : ""}
              ${NEXT[o.status] ? `<button class="btn btn--ghost" data-next="${o.id}" data-to="${NEXT[o.status]}">${STATUS_LABEL[NEXT[o.status]]}</button>` : ""}
              ${["paid", "making", "ready", "served"].includes(o.status) && auth.can("refund") ? `<button class="btn btn--ghost" data-refund="${o.id}" style="color:var(--danger)">คืนเงิน</button>` : ""}
            </div>
          </div>`).join("") : `<p style="color:var(--ink-500)">ยังไม่มีออเดอร์วันนี้</p>`}
      </div>
      <button class="btn btn--ghost btn--block" data-close>ปิด</button>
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
  new Date(dayStart(s)).toLocaleDateString(SHOP.locale, opts);
const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);

const PRESETS = [
  { id: "today", label: "วันนี้", range: () => [todayIso(), todayIso()] },
  { id: "yesterday", label: "เมื่อวาน", range: () => [addDays(todayIso(), -1), addDays(todayIso(), -1)] },
  { id: "7d", label: "7 วันล่าสุด", range: () => [addDays(todayIso(), -6), todayIso()] },
  { id: "30d", label: "30 วันล่าสุด", range: () => [addDays(todayIso(), -29), todayIso()] },
  { id: "month", label: "เดือนนี้", range: () => [todayIso().slice(0, 8) + "01", todayIso()] },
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
  const dt = (t) => new Date(t).toLocaleString(SHOP.locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const pm = (m) => (m === "cash" ? "เงินสด" : m === "promptpay" ? "PromptPay" : "—");

  $("#reports").innerHTML = `
    <div class="rep-head">
      <button class="btn btn--ghost" id="btnBack">← กลับไปขาย</button>
      <div>
        <h1 class="rep-title">รายงานยอดขาย</h1>
        <p class="rep-sub">${esc(rangeLabel)}</p>
      </div>
    </div>

    <div class="card rep-filter">
      <div class="seg" role="group" aria-label="ช่วงเวลา">
        ${PRESETS.map((p) => `<button type="button" data-preset="${p.id}" aria-pressed="${rep.preset === p.id}">${p.label}</button>`).join("")}
      </div>
      <div class="rep-custom">
        <label>จาก <input class="field" type="date" id="repFrom" value="${from}" max="${todayIso()}" /></label>
        <label>ถึง <input class="field" type="date" id="repTo" value="${to}" max="${todayIso()}" /></label>
        <button class="btn btn--ghost" id="repApply">ดูช่วงนี้</button>
      </div>
    </div>

    <div class="kpis">
      <div class="kpi kpi--hero">
        <div class="kpi__label">ยอดขายสุทธิ</div>
        <div class="kpi__value num">${money(all.revenue)}</div>
        <div class="kpi__sub">หักยอดคืนเงินแล้ว</div>
      </div>
      <div class="kpi">
        <div class="kpi__label">ออเดอร์ที่จ่ายแล้ว</div>
        <div class="kpi__value num">${all.count}</div>
        <div class="kpi__sub">บิล</div>
      </div>
      <div class="kpi">
        <div class="kpi__label">เฉลี่ยต่อบิล</div>
        <div class="kpi__value num">${money(all.avg)}</div>
      </div>
      <div class="kpi ${all.refundCount ? "kpi--warn" : ""}">
        <div class="kpi__label">คืนเงิน</div>
        <div class="kpi__value num">${money(all.refundTotal)}</div>
        <div class="kpi__sub">${all.refundCount} บิล</div>
      </div>
    </div>

    <div class="grid-2">
      <section class="card">
        <h3>หน้าร้าน กับ อีเว้นต์</h3>
        <div class="split" aria-hidden="true">
          <i style="width:${pct(shop.revenue, all.revenue)}%"></i><i class="split__ev" style="width:${pct(booth.revenue, all.revenue)}%"></i>
        </div>
        <ul class="legend">
          <li><span class="dot"></span><span>หน้าร้าน</span><b class="num">${money(shop.revenue)}</b><span class="muted num">${shop.count} บิล · ${pct(shop.revenue, all.revenue)}%</span></li>
          <li><span class="dot dot--ev"></span><span>อีเว้นต์</span><b class="num">${money(booth.revenue)}</b><span class="muted num">${booth.count} บิล · ${pct(booth.revenue, all.revenue)}%</span></li>
        </ul>
      </section>
      <section class="card">
        <h3>ช่องทางชำระเงิน</h3>
        <ul class="legend">
          <li><span>เงินสด</span><b class="num">${money(all.byMethod.cash)}</b><span class="muted num">${pct(all.byMethod.cash, all.revenue)}%</span></li>
          <li><span>PromptPay</span><b class="num">${money(all.byMethod.promptpay)}</b><span class="muted num">${pct(all.byMethod.promptpay, all.revenue)}%</span></li>
        </ul>
        <div class="split split--thin" aria-hidden="true">
          <i style="width:${pct(all.byMethod.cash, all.revenue)}%"></i><i class="split__ev" style="width:${pct(all.byMethod.promptpay, all.revenue)}%"></i>
        </div>
      </section>
    </div>

    <section class="card">
      <h3>ยอดรายวัน</h3>
      ${days.length ? `
        <div class="table-wrap"><table>
          <thead><tr><th>วัน</th><th class="num col-opt">บิล</th><th class="num col-opt">หน้าร้าน</th><th class="num col-opt">อีเว้นต์</th><th>ยอดรวม</th></tr></thead>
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
        : `<p class="muted">ไม่มียอดขายในช่วงนี้</p>`}
    </section>

    <div class="grid-2">
      <section class="card">
        <h3>เมนูขายดี</h3>
        ${topItems.length ? `<ol class="rank">
          ${topItems.map((i) => `
            <li>
              <div class="rank__top"><span>${esc(i.name)}</span><b class="num">${money(i.sum)}</b></div>
              <div class="row-bar"><i style="width:${pct(i.sum, maxItem)}%"></i></div>
              <div class="muted num">${i.qty} ชิ้น</div>
            </li>`).join("")}
        </ol>` : `<p class="muted">ยังไม่มีรายการในช่วงนี้</p>`}
      </section>
      <section class="card">
        <h3>งานอีเว้นต์ในช่วงนี้</h3>
        ${events.length ? `<div class="table-wrap"><table>
          <thead><tr><th>งาน</th><th>วันที่</th><th class="num col-opt">บิล</th><th class="num">ยอดสุทธิ</th></tr></thead>
          <tbody>
            ${events.map(({ ev, sum }) => `
              <tr><td>${esc(ev.name)}<div class="muted">${esc(ev.place ?? "")}${ev.status === "open" ? " · เปิดอยู่" : ""}</div></td>
              <td>${fmtDay(ev.date, { day: "numeric", month: "short" })}</td>
              <td class="num col-opt">${sum.count}</td><td class="num">${money(sum.revenue)}</td></tr>`).join("")}
          </tbody>
        </table></div>` : `<p class="muted">ไม่มีงานอีเว้นต์ในช่วงนี้</p>`}
      </section>
    </div>

    <section class="card">
      <h3>รายการคืนเงิน ${refunds.length ? `<span class="count-pill">${refunds.length}</span>` : ""}</h3>
      ${refunds.length ? `<div class="table-wrap"><table>
        <thead><tr><th>เวลา</th><th>คิว</th><th class="num">ยอด</th><th>เหตุผล</th><th>ผู้ดำเนินการ</th></tr></thead>
        <tbody>
          ${refunds.map((o) => `
            <tr><td>${dt(o.refundedAt ?? o.createdAt)}</td><td>${fmtQueue(o.queue)}</td><td class="num">${money(o.total)}</td>
            <td>${esc(o.refundReason ?? "")}</td><td>${esc(o.refundBy ?? "")}</td></tr>`).join("")}
        </tbody>
      </table></div>` : `<p class="muted">ไม่มีการคืนเงินในช่วงนี้</p>`}
    </section>

    <details class="card">
      <summary><h3>ประวัติการทำรายการ</h3></summary>
      ${log.length ? `<div class="table-wrap"><table>
        <thead><tr><th>เวลา</th><th>ใคร</th><th>ทำอะไร</th><th>รายละเอียด</th></tr></thead>
        <tbody>
          ${log.map((a) => `<tr><td>${dt(a.t)}</td><td>${esc(a.by)}</td><td>${esc(a.action)}</td><td>${esc(a.detail)}</td></tr>`).join("")}
        </tbody>
      </table></div>` : `<p class="muted">ไม่มีประวัติในช่วงนี้</p>`}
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
    const t = $("#repTo").value;
    if (!f || !t) return toast("เลือกวันที่ให้ครบทั้งสองช่อง");
    rep.preset = "custom";
    rep.from = f;
    rep.to = t;
    renderReports();
  };
}

$("#btnReports").onclick = () => {
  if (!auth.can("viewReports")) return toast("เฉพาะเจ้าของร้าน");
  $("#app").hidden = true;
  $("#reports").hidden = false;
  renderReports();
};

/* ==========================================================
   RENDER + BOOT
   ========================================================== */
/* ==========================================================
   MENU MANAGER — add / edit / delete products (owner & admin)
   ========================================================== */
function currentMenu() { return store.get().menu ?? MENU; }

function openMenuManager() {
  if (!auth.can("editMenu")) return toast("สิทธิ์ของคุณไม่รองรับการทำรายการนี้");
  const list = currentMenu();
  const rows = CATEGORIES.map((c) => {
    const items = list.filter((m) => m.cat === c.id);
    return `
      <h3 style="margin:20px 0 6px;font-size:var(--fs-md)">${esc(c.label)} <span style="color:var(--ink-500);font-weight:700">· ${items.length}</span></h3>
      ${items.length ? items.map((m) => `
        <div class="mgr-row">
          <span class="mgr-emoji">${esc(m.emoji ?? "")}</span>
          <div>
            <div class="line__name">${esc(m.name)} ${m.active === false ? '<span class="item__badge">ซ่อนอยู่</span>' : ""}</div>
            <div class="line__note">${money(m.price)}${m.options?.length ? " · " + esc(m.options.join(", ")) : ""}</div>
          </div>
          <button class="btn btn--ghost" data-edit="${m.id}" style="min-height:44px">แก้ไข</button>
        </div>`).join("") : `<p style="color:var(--ink-500);margin:4px 0">ยังไม่มีสินค้าในหมวดนี้</p>`}`;
  }).join("");

  openModal(`
    <div class="sheet sheet--wide">
      <div style="display:flex;align-items:center;gap:12px">
        <h2 style="margin:0">จัดการสินค้า</h2>
        <button class="btn btn--brand" id="mgrAdd" style="margin-left:auto">+ เพิ่มสินค้า</button>
      </div>
      <div>${rows}</div>
      <button class="btn btn--ghost btn--block" data-close>ปิด</button>
    </div>`, {
    onMount(m) {
      m.querySelector("[data-close]").onclick = closeModal;
      m.querySelector("#mgrAdd").onclick = () => openItemForm(null);
      $$("[data-edit]", m).forEach((b) => (b.onclick = () => {
        const item = currentMenu().find((x) => x.id === b.dataset.edit);
        if (item) openItemForm(item);
      }));
    },
  });
}

function openItemForm(item) {
  if (!auth.can("editMenu")) return toast("สิทธิ์ของคุณไม่รองรับการทำรายการนี้");
  const isNew = !item;
  const v = item ?? { id: null, cat: CATEGORIES[0].id, name: "", price: "", emoji: "", options: [], badge: "", active: true };
  openModal(`
    <form class="sheet sheet--wide" id="itemForm" autocomplete="off">
      <h2 style="margin:0">${isNew ? "เพิ่มสินค้าใหม่" : "แก้ไขสินค้า"}</h2>
      <div class="form-grid">
        <label class="span-2">ชื่อสินค้า
          <input class="field" name="name" required maxlength="60" value="${esc(v.name)}" placeholder="เช่น ลาเต้" />
        </label>
        <label>หมวด
          <select class="field" name="cat">
            ${CATEGORIES.map((c) => `<option value="${c.id}" ${c.id === v.cat ? "selected" : ""}>${esc(c.label)}</option>`).join("")}
          </select>
        </label>
        <label>ราคา (บาท)
          <input class="field num" name="price" type="number" inputmode="numeric" min="0" step="1" required value="${v.price}" />
        </label>
        <label>อีโมจิ / ไอคอน
          <input class="field" name="emoji" maxlength="4" value="${esc(v.emoji ?? "")}" placeholder="☕" />
        </label>
        <label>ป้าย (ไม่บังคับ)
          <input class="field" name="badge" maxlength="20" value="${esc(v.badge ?? "")}" placeholder="เช่น ขายดี" />
        </label>
        <label class="span-2">ตัวเลือก (คั่นด้วยคอมมา ไม่บังคับ)
          <input class="field" name="options" value="${esc((v.options ?? []).join(", "))}" placeholder="เช่น เย็น, ร้อน" />
        </label>
        <label class="check span-2">
          <input type="checkbox" name="active" ${v.active !== false ? "checked" : ""} /> แสดงในหน้าขาย
        </label>
      </div>
      <div class="error" id="itemErr"></div>
      <div class="pay-row">
        <button type="button" class="btn btn--ghost" data-close>ยกเลิก</button>
        <button class="btn btn--brand" type="submit">บันทึก</button>
      </div>
      ${isNew ? "" : `<button type="button" class="btn btn--ghost btn--block" id="itemDelete" style="color:var(--danger)">ลบสินค้านี้</button>`}
    </form>`, {
    onMount(m) {
      const form = m.querySelector("#itemForm");
      m.querySelector("[data-close]").onclick = () => openMenuManager();
      form.onsubmit = (e) => {
        e.preventDefault();
        const f = new FormData(form);
        const name = String(f.get("name") ?? "").trim();
        const price = Number(f.get("price"));
        if (!name) return ($("#itemErr", m).textContent = "กรุณาใส่ชื่อสินค้า");
        if (!Number.isInteger(price) || price < 0) return ($("#itemErr", m).textContent = "ราคาต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป");
        const saved = {
          id: v.id ?? "p" + Date.now().toString(36),
          cat: String(f.get("cat")),
          name,
          price,
          emoji: String(f.get("emoji") ?? "").trim() || "🍽",
          badge: String(f.get("badge") ?? "").trim() || undefined,
          options: String(f.get("options") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
          active: f.get("active") === "on",
        };
        store.upsertMenuItem(saved, auth.actor());
        toast(isNew ? "เพิ่มสินค้าแล้ว" : "บันทึกการแก้ไขแล้ว");
        openMenuManager();
        renderAll();
      };
      const del = m.querySelector("#itemDelete");
      if (del) del.onclick = () => {
        openModal(`
          <div class="sheet">
            <h2 style="margin:0">ลบ “${esc(v.name)}”?</h2>
            <p style="color:var(--ink-500);margin:0">ออเดอร์เดิมยังคงมีชื่อและราคาเดิม แต่สินค้านี้จะไม่แสดงในหน้าขายอีก</p>
            <div class="pay-row">
              <button class="btn btn--ghost" data-close>ยกเลิก</button>
              <button class="btn btn--brand" id="confirmDel" style="background:var(--danger)">ลบเลย</button>
            </div>
          </div>`, {
          onMount(c) {
            c.querySelector("[data-close]").onclick = () => openItemForm(item);
            c.querySelector("#confirmDel").onclick = () => {
              store.deleteMenuItem(v.id, auth.actor());
              toast("ลบสินค้าแล้ว");
              openMenuManager();
              renderAll();
            };
          },
        });
      };
    },
  });
}

function renderAll() {
  if ($("#app").hidden) return;
  renderScope();
  renderCategories();
  renderMenu();
  renderCart();
}

store.subscribe(() => {
  if (!$("#app").hidden) renderAll();
  if (!$("#reports").hidden) renderReports();
});


$("#lockScreen").hidden = false;
initLock({ onUnlock: () => showApp() });

/* connection badge (MVP: offline/online only) */
const dot = document.createElement("span");
dot.className = "status-dot";
dot.dataset.state = navigator.onLine ? "online" : "offline";
dot.textContent = navigator.onLine ? "ออนไลน์" : "ออฟไลน์";
$("#userLine").parentElement.appendChild(dot);
window.addEventListener("online", () => { dot.dataset.state = "online"; dot.textContent = "ออนไลน์"; });
window.addEventListener("offline", () => { dot.dataset.state = "offline"; dot.textContent = "ออฟไลน์"; });
