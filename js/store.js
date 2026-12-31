/* ==========================================================
   STORE — single source of truth for orders, events, audit.
   MVP: localStorage + BroadcastChannel (syncs tabs/windows on
   the same browser). For true multi-device sync, replace
   `persist` and `subscribe` with a backend (e.g. Supabase
   Realtime). The rest of the app does not need to change.
   ========================================================== */

import { MENU, fmtQueue, STAMP_RULE } from "./config.js";

const KEY = "pos.v1";
const channel = "BroadcastChannel" in window ? new BroadcastChannel("pos.v1") : null;
const listeners = new Set();

const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

const blank = () => ({
  version: 0,              // increments on every change (optimistic locking)
  events: [],              // { id, name, date, place, status: "open"|"closed" }
  activeScope: "store",    // "store" | eventId
  queueNo: { store: 0 },   // per-scope queue counter, resets on new day/event
  orders: [],              // see makeOrder()
  audit: [],               // { t, by, action, detail }
  stock: [],               // { id, name, unit, qty, lowAt }
  customers: {},           // phone -> { phone, stamps, visits, rewards }
});

/* Stock and stamps move only when money changes hands (paid), and move back on refund. */
const cupsIn = (o) => o.lines.reduce((n, l) => n + l.qty, 0);
function applyPaid(s, o) {
  const menu = s.menu ?? MENU;
  o.lines.forEach((l) => {
    const m = menu.find((x) => x.id === l.id);
    Object.entries(m?.stockUse ?? {}).forEach(([sid, amt]) => {
      const it = s.stock.find((x) => x.id === sid);
      if (it) it.qty -= amt * l.qty;
    });
  });
  o.stockApplied = true;
  if (o.customerPhone) {
    const c = (s.customers[o.customerPhone] ??= { phone: o.customerPhone, stamps: 0, visits: 0, rewards: 0 });
    o.stampsGiven = cupsIn(o) * STAMP_RULE.perCup;
    c.stamps += o.stampsGiven;
    c.visits += 1;
  }
}
function reversePaid(s, o) {
  const menu = s.menu ?? MENU;
  if (o.stockApplied) {
    o.lines.forEach((l) => {
      const m = menu.find((x) => x.id === l.id);
      Object.entries(m?.stockUse ?? {}).forEach(([sid, amt]) => {
        const it = s.stock.find((x) => x.id === sid);
        if (it) it.qty += amt * l.qty;
      });
    });
    o.stockApplied = false;
  }
  if (o.stampsGiven && o.customerPhone && s.customers[o.customerPhone]) {
    const c = s.customers[o.customerPhone];
    c.stamps = Math.max(0, c.stamps - o.stampsGiven);
    c.visits = Math.max(0, c.visits - 1);
    o.stampsGiven = 0;
  }
}

let state = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...blank(), ...JSON.parse(raw) } : blank();
  } catch {
    return blank();
  }
}

function persist(next, { broadcast = true } = {}) {
  state = next;
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage full */ }
  listeners.forEach((fn) => fn(state));
  if (broadcast && channel) channel.postMessage({ type: "state", version: state.version });
}

channel?.addEventListener("message", (e) => {
  if (e.data?.type === "state") {
    const fresh = load();
    if (fresh.version > state.version) persist(fresh, { broadcast: false });
  }
});

/* Commit a change. Returns false if another device changed the
   state first (version mismatch) — caller should reload & retry. */
function commit(mutator, expectedVersion = state.version) {
  if (expectedVersion !== state.version) {
    state = load(); // pull latest before rejecting
    listeners.forEach((fn) => fn(state));
    return false;
  }
  const draft = structuredClone(state);
  mutator(draft);
  draft.version = state.version + 1;
  persist(draft);
  return true;
}

export const store = {
  get: () => state,
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  /* ---- events ---- */
  createEvent(ev, by) {
    return commit((s) => {
      s.events.push({ id: uid(), status: "open", ...ev });
      s.audit.push({ t: Date.now(), by, action: "create_event", detail: ev.name });
    });
  },
  setScope(scope, by) {
    return commit((s) => {
      s.activeScope = scope;
      s.audit.push({ t: Date.now(), by, action: "switch_scope", detail: scope });
    });
  },
  closeEvent(id, by) {
    return commit((s) => {
      const ev = s.events.find((e) => e.id === id);
      if (ev) ev.status = "closed";
      s.audit.push({ t: Date.now(), by, action: "close_event", detail: id });
    });
  },

  /* ---- orders ---- */
  nextQueue(scope) {
    return state.queueNo[scope] ?? 0;
  },
  placeOrder(order, by) {
    const v = state.version;
    return commit((s) => {
      const scope = s.activeScope;
      s.queueNo[scope] = (s.queueNo[scope] ?? 0) + 1;
      const o = {
        id: uid(),
        queue: s.queueNo[scope],
        scope,
        status: "unpaid",       // unpaid -> paid -> making -> ready -> served
        createdAt: Date.now(),
        createdBy: by,
        paidBy: null,
        paidAt: null,
        payMethod: null,
        ...order,
      };
      s.orders.push(o);
      s.audit.push({ t: Date.now(), by, action: "place_order", detail: `${fmtQueue(o.queue)} ${o.total}฿` });
    }, v);
  },
  markPaid(orderId, method, by) {
    return commit((s) => {
      const o = s.orders.find((x) => x.id === orderId);
      if (!o || o.status !== "unpaid") return;
      Object.assign(o, { status: "paid", payMethod: method, paidBy: by, paidAt: Date.now() });
      applyPaid(s, o);
      s.audit.push({ t: Date.now(), by, action: "mark_paid", detail: `${fmtQueue(o.queue)} ${method}` });
    });
  },
  setStatus(orderId, status, by) {
    return commit((s) => {
      const o = s.orders.find((x) => x.id === orderId);
      if (o) o.status = status;
    });
  },
  /* Cancel an UNPAID order (no money changed hands). */
  voidOrder(orderId, by, reason) {
    return commit((s) => {
      const o = s.orders.find((x) => x.id === orderId);
      if (!o || o.status !== "unpaid") return;
      Object.assign(o, { status: "void", voidReason: reason, voidBy: by, voidedAt: Date.now() });
      s.audit.push({ t: Date.now(), by, action: "void_order", detail: `${fmtQueue(o.queue)} · ${reason}` });
    });
  },
  /* Refund a PAID order. Money is returned, so the order drops out of revenue.
     Caller must check auth.can("refund"). */
  refundOrder(orderId, by, reason) {
    return commit((s) => {
      const o = s.orders.find((x) => x.id === orderId);
      if (!o || !["paid", "making", "ready", "served"].includes(o.status)) return;
      Object.assign(o, { status: "refunded", refundReason: reason, refundBy: by, refundedAt: Date.now() });
      reversePaid(s, o);
      s.audit.push({ t: Date.now(), by, action: "refund_order", detail: `${fmtQueue(o.queue)} ${o.total}฿ · ${reason}` });
    });
  },

  /* ---- stock (ของในแก้ว) — owner only ---- */
  upsertStock(item, by) {
    return commit((s) => {
      const i = s.stock.findIndex((x) => x.id === item.id);
      if (i >= 0) s.stock[i] = { ...s.stock[i], ...item };
      else s.stock.push(item);
      s.audit.push({ t: Date.now(), by, action: i >= 0 ? "edit_stock" : "add_stock", detail: item.name });
    });
  },
  receiveStock(id, amount, by) {
    return commit((s) => {
      const it = s.stock.find((x) => x.id === id);
      if (!it || !(amount > 0)) return;
      it.qty += amount;
      s.audit.push({ t: Date.now(), by, action: "receive_stock", detail: `${it.name} +${amount}` });
    });
  },
  deleteStock(id, by) {
    return commit((s) => {
      const it = s.stock.find((x) => x.id === id);
      s.stock = s.stock.filter((x) => x.id !== id);
      s.audit.push({ t: Date.now(), by, action: "delete_stock", detail: it?.name ?? id });
    });
  },

  /* ---- customers & stamps — owner only ---- */
  redeemReward(phone, by) {
    return commit((s) => {
      const c = s.customers[phone];
      if (!c || c.stamps < STAMP_RULE.rewardAt) return;
      c.stamps -= STAMP_RULE.rewardAt;
      c.rewards += 1;
      s.audit.push({ t: Date.now(), by, action: "redeem_stamps", detail: phone });
    });
  },

  /* ---- menu (products) — owner & admin only; UI enforces, see auth.can("editMenu") ---- */
  upsertMenuItem(item, by) {
    return commit((s) => {
      if (!s.menu) s.menu = structuredClone(MENU);
      const i = s.menu.findIndex((x) => x.id === item.id);
      if (i >= 0) s.menu[i] = { ...s.menu[i], ...item };
      else s.menu.push(item);
      s.audit.push({ t: Date.now(), by, action: i >= 0 ? "edit_menu" : "add_menu", detail: item.name });
    });
  },
  deleteMenuItem(id, by) {
    return commit((s) => {
      if (!s.menu) s.menu = structuredClone(MENU);
      const it = s.menu.find((x) => x.id === id);
      s.menu = s.menu.filter((x) => x.id !== id);
      s.audit.push({ t: Date.now(), by, action: "delete_menu", detail: it?.name ?? id });
    });
  },

  /* ---- reporting helpers ---- */
  ordersFor(scope, day) {
    return state.orders.filter(
      (o) => o.status !== "void" && o.scope === scope && (!day || o.createdAt >= day.start && o.createdAt < day.end)
    );
  },
};

/* Quick helper for a calendar day in local time */
export function dayRange(d = new Date()) {
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return { start, end: start + 86400000 };
}
