/* ==========================================================
   POS — main screen controller (sell, queue, pay, reports)
   ========================================================== */

import { SHOP, CATEGORIES, MENU } from "./config.js";
import { auth } from "./auth.js";
import { store, dayRange } from "./store.js";
import { promptPayPayload } from "./promptpay.js";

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
   LOCK SCREEN (PIN)
   ========================================================== */
let pin = "";
function renderKeypad() {
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"];
  $("#keypad").innerHTML = keys
    .map((k) => (k ? `<button data-k="${k}" aria-label="${k === "⌫" ? "ลบ" : k}">${k}</button>` : "<span></span>"))
    .join("");
}
function paintDots() {
  $$("#pinDots i").forEach((d, i) => d.classList.toggle("on", i < pin.length));
}
async function submitPin() {
  if (pin.length < 4) return;
  const who = await auth.login(pin);
  pin = "";
  paintDots();
  if (!who) {
    $("#pinError").textContent = "รหัสไม่ถูกต้อง ลองอีกครั้ง";
    const card = $("#lockCard");          // shake the card on a wrong PIN
    card.classList.remove("shake");
    void card.offsetWidth;
    card.classList.add("shake");
    return;
  }
  $("#pinError").textContent = "";
  showApp();
}
$("#keypad").addEventListener("click", (e) => {
  const k = e.target.closest("button")?.dataset.k;
  if (!k) return;
  if (k === "⌫") pin = pin.slice(0, -1);
  else if (pin.length < 4) pin += k;
  paintDots();
  if (pin.length === 4) submitPin();
});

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
  $("#userLine").textContent = `${auth.user?.name ?? ""} · ${auth.user?.role === "owner" ? "เจ้าของ" : "พนักงาน"}`;
  $("#shopName").textContent = SHOP.name;
}

$("#btnLock").onclick = () => auth.lock();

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
        if (auth.can("editMenu")) $("#btnNewEvent").click();   // owner: create the first event
        else toast("ยังไม่มีงานที่เปิดอยู่ — ให้เจ้าของเปิดงานก่อน");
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
  if (!auth.can("editMenu")) return toast("สิทธิ์ของคุณไม่รองรับการทำรายการนี้");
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
  $("#btnCloseEvent").hidden = !isEvent || !auth.can("editMenu");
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
  const items = MENU.filter((m) => m.cat === ui.category);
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
  const item = MENU.find((m) => m.id === id);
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
  $("#nextQueue").textContent = "#" + ((store.get().queueNo[currentScope()] ?? 0) + 1);
}

$("#btnClear").onclick = () => { ui.cart = []; renderCart(); };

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
      <h2>เงินสด · คิว #${order.queue}</h2>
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
        toast(`รับเงินแล้ว คิว #${order.queue}`);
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
      <h2>สแกนจ่าย · คิว #${order.queue}</h2>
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
        toast(`บันทึกการชำระแล้ว คิว #${order.queue}`);
      };
    },
  });
};

/* ==========================================================
   TODAY'S QUEUE — kitchen/counter status buttons
   ========================================================== */
const STATUS_LABEL = { unpaid: "รอชำระ", paid: "ชำระแล้ว", making: "กำลังทำ", ready: "พร้อมรับ", served: "รับแล้ว", void: "ยกเลิก" };
const NEXT = { paid: "making", making: "ready", ready: "served" };

$("#btnQueue").onclick = () => {
  const scope = currentScope();
  const day = dayRange();
  const list = store.ordersFor(scope, day).slice().reverse();
  openModal(`
    <div class="sheet" style="max-height:82dvh;overflow:auto">
      <h2>คิววันนี้</h2>
      <div style="display:grid;gap:10px">
        ${list.length ? list.map((o) => `
          <div class="line" style="grid-template-columns:1fr auto;align-items:center">
            <div>
              <div class="line__name">คิว #${o.queue} · ${money(o.total)}</div>
              <div class="line__note">${esc(STATUS_LABEL[o.status] ?? o.status)} · ${esc(o.payMethod ?? "")}</div>
            </div>
            <div style="display:flex;gap:8px">
              ${o.status === "unpaid" ? `<button class="btn btn--brand" data-pay="${o.id}">รับเงิน</button>` : ""}
              ${NEXT[o.status] ? `<button class="btn btn--ghost" data-next="${o.id}" data-to="${NEXT[o.status]}">${STATUS_LABEL[NEXT[o.status]]}</button>` : ""}
            </div>
          </div>`).join("") : `<p style="color:var(--ink-500)">ยังไม่มีออเดอร์วันนี้</p>`}
      </div>
      <button class="btn btn--ghost btn--block" data-close>ปิด</button>
    </div>`, {
    onMount(m) {
      m.querySelector("[data-close]").onclick = closeModal;
      $$("[data-next]", m).forEach((b) => (b.onclick = () => {
        store.setStatus(b.dataset.next, b.dataset.to, auth.actor());
        closeModal(); renderAll(); $("#btnQueue").click();
      }));
      $$("[data-pay]", m).forEach((b) => (b.onclick = () => {
        store.markPaid(b.dataset.pay, "cash", auth.actor());
        closeModal(); renderAll(); $("#btnQueue").click();
      }));
    },
  });
};

/* ==========================================================
   REPORTS (owner only) — daily sales split by store vs event
   ========================================================== */
function summarize(orders) {
  const paid = orders.filter((o) => o.status !== "unpaid");
  const revenue = paid.reduce((s, o) => s + o.total, 0);
  const byMethod = {};
  paid.forEach((o) => (byMethod[o.payMethod ?? "-"] = (byMethod[o.payMethod ?? "-"] ?? 0) + o.total));
  const items = {};
  paid.forEach((o) => o.lines.forEach((l) => {
    const k = l.name;
    items[k] = items[k] ?? { name: k, qty: 0, sum: 0 };
    items[k].qty += l.qty;
    items[k].sum += l.qty * l.price;
  }));
  return { count: paid.length, revenue, byMethod, items: Object.values(items).sort((a, b) => b.sum - a.sum) };
}

$("#btnReports").onclick = () => {
  if (!auth.can("viewReports")) return toast("เฉพาะเจ้าของร้าน");
  $("#app").hidden = true;
  $("#reports").hidden = false;
  renderReports();
};

function renderReports() {
  const day = dayRange();
  const store_ = summarize(store.ordersFor("store", day));
  const events = store.get().events.filter((e) => e.status === "open" || e.status === "closed");
  const evSummaries = events.map((e) => ({ ev: e, s: summarize(store.ordersFor(e.id, null)) }));
  const total = store_.revenue + evSummaries.reduce((a, b) => a + b.s.revenue, 0);

  $("#reports").innerHTML = `
    <header class="topbar" style="margin:-24px -24px 24px">
      <div class="topbar__title">รายงานยอดขาย</div>
      <button class="btn btn--ghost" id="btnBack" style="margin-left:auto">← กลับไปขาย</button>
    </header>
    <div class="kpis">
      <div class="kpi"><div class="kpi__label">ยอดรวมวันนี้ (หน้าร้าน)</div><div class="kpi__value num">${money(store_.revenue)}</div></div>
      <div class="kpi"><div class="kpi__label">ออเดอร์ที่ชำระแล้ว</div><div class="kpi__value num">${store_.count}</div></div>
      <div class="kpi"><div class="kpi__label">ยอดรวมทุกช่องทาง (ตลอดงาน)</div><div class="kpi__value num">${money(total)}</div></div>
    </div>

    <h3 style="margin:32px 0 12px">ยอดแยกตามงานอีเว้นต์</h3>
    <table>
      <thead><tr><th>งาน</th><th>วันที่</th><th>สถานะ</th><th class="num">ออเดอร์</th><th class="num">ยอด</th></tr></thead>
      <tbody>
        ${evSummaries.length ? evSummaries.map(({ ev, s }) => `
          <tr><td>${esc(ev.name)}</td><td>${esc(ev.date)}</td><td>${ev.status === "open" ? "เปิดอยู่" : "ปิดแล้ว"}</td>
          <td class="num">${s.count}</td><td class="num">${money(s.revenue)}</td></tr>`).join("")
          : `<tr><td colspan="5" style="color:var(--ink-500)">ยังไม่มีงานอีเว้นต์</td></tr>`}
      </tbody>
    </table>

    <h3 style="margin:32px 0 12px">เมนูขายดีวันนี้ (หน้าร้าน)</h3>
    <table>
      <thead><tr><th>เมนู</th><th class="num">จำนวน</th><th class="num">ยอด</th></tr></thead>
      <tbody>
        ${store_.items.length ? store_.items.map((i) => `
          <tr><td>${esc(i.name)}</td><td class="num">${i.qty}</td><td class="num">${money(i.sum)}</td></tr>`).join("")
          : `<tr><td colspan="3" style="color:var(--ink-500)">ยังไม่มีรายการ</td></tr>`}
      </tbody>
    </table>

    <h3 style="margin:32px 0 12px">บันทึกการใช้งาน (audit)</h3>
    <table>
      <thead><tr><th>เวลา</th><th>ใคร</th><th>ทำอะไร</th><th>รายละเอียด</th></tr></thead>
      <tbody>
        ${store.get().audit.slice(-30).reverse().map((a) => `
          <tr><td class="num">${new Date(a.t).toLocaleTimeString(SHOP.locale)}</td><td>${esc(a.by)}</td><td>${esc(a.action)}</td><td>${esc(a.detail)}</td></tr>`).join("")}
      </tbody>
    </table>
  `;
  $("#btnBack").onclick = () => {
    $("#reports").hidden = true;
    $("#app").hidden = false;
  };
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
  if (!$("#app").hidden) renderAll();
  if (!$("#reports").hidden) renderReports();
});

/* keyboard: cashier can type a PIN with a physical keyboard on the lock screen */
window.addEventListener("keydown", (e) => {
  if (!$("#lockScreen").hidden) {
    if (/^\d$/.test(e.key) && pin.length < 4) pin += e.key;
    else if (e.key === "Backspace") pin = pin.slice(0, -1);
    else return;
    paintDots();
    if (pin.length === 4) submitPin();
  }
});

renderKeypad();
paintDots();
$("#lockScreen").hidden = false;
{
  const h = new Date().getHours();
  $("#greet").textContent = h < 11 ? "สวัสดียามเช้า ☀️" : h < 17 ? "สวัสดียามบ่าย 🌤" : "สวัสดียามเย็น 🌙";
}

/* connection badge (MVP: offline/online only) */
const dot = document.createElement("span");
dot.className = "status-dot";
dot.dataset.state = navigator.onLine ? "online" : "offline";
dot.textContent = navigator.onLine ? "ออนไลน์" : "ออฟไลน์";
$("#userLine").parentElement.appendChild(dot);
window.addEventListener("online", () => { dot.dataset.state = "online"; dot.textContent = "ออนไลน์"; });
window.addEventListener("offline", () => { dot.dataset.state = "offline"; dot.textContent = "ออฟไลน์"; });
