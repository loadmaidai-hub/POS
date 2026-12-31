/* ==========================================================
   QUEUE DISPLAY — read-only screen for customers.
   Shows paid orders as "making" or "ready". Never shows names,
   prices or payment info.
   ========================================================== */

import { store, dayRange } from "./store.js";
import { fmtQueue } from "./config.js";
import { t, locale, applyI18n, onLangChange, bindLangButtons } from "./i18n.js";

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function render() {
  const s = store.get();
  const scope = s.activeScope;
  const ev = s.events.find((e) => e.id === scope);
  $("#title").textContent = scope === "store" ? t("queue.yours") : t("queue.eventTitle", { name: ev?.name ?? "" });

  const orders = store.ordersFor(scope, dayRange());
  const making = orders.filter((o) => o.status === "paid" || o.status === "making");
  const ready = orders.filter((o) => o.status === "ready");

  const card = (o, cls, label) => `
    <div class="queue-card ${cls}">
      <div class="queue-card__no num">${fmtQueue(o.queue)}</div>
      <div class="queue-card__label">${esc(label)}</div>
    </div>`;

  const cards = [
    ...ready.map((o) => card(o, "queue-card--ready", t("queue.ready"))),
    ...making.map((o) => card(o, "queue-card--making", t("queue.making"))),
  ];

  $("#grid").innerHTML = cards.length
    ? cards.join("")
    : `<p style="font-size:clamp(20px,3vw,36px);opacity:.6;margin:0">${t("queue.none")}</p>`;
}

function tickClock() {
  $("#clock").textContent = new Date().toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
}

applyI18n();
bindLangButtons();
store.subscribe(render);
onLangChange(() => { render(); tickClock(); });
// keep this screen current even when it lives in another window
window.addEventListener("storage", (e) => { if (e.key === "pos.v1") render(); });
setInterval(tickClock, 1000);
tickClock();
render();
