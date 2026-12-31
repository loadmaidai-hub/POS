/* ==========================================================
   LOCK SCREEN — pick a user, enter a 4-digit PIN.
   - Pick-user first, so each person signs in with their own PIN
   - 5 wrong PINs → 30 s cooldown (in-memory; server-side limits later)
   - Keyboard: digits, Backspace, Esc (back to user list)
   - Live clock, time-of-day greeting, theme switch
   ========================================================== */

import { STAFF } from "./config.js";
import { auth } from "./auth.js";
import { bindThemeButtons } from "./theme.js";
import { t, locale, onLangChange, applyI18n } from "./i18n.js";

const MAX_TRIES = 5;
const COOLDOWN_S = 30;

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let selected = null;      // staff record chosen on the user list
let pin = "";
let fails = 0;
let cooldownUntil = 0;
let cooldownTimer = null;
let onUnlock = () => {};

/* ---------- rendering ---------- */
function renderUsers() {
  $("#lockUsers").innerHTML = STAFF.map((s) => `
    <button class="user-chip" type="button" data-id="${esc(s.id)}">
      <span class="avatar" aria-hidden="true">${esc(s.name.trim().charAt(0))}</span>
      <span class="user-chip__text">
        <span class="user-chip__name">${esc(s.name)}</span>
        <span class="user-chip__role">${t("role." + s.role)}</span>
      </span>
    </button>`).join("");
}

function renderKeypad() {
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"];
  $("#keypad").innerHTML = keys
    .map((k) => (k ? `<button type="button" data-k="${k}" aria-label="${k === "⌫" ? t("lock.delete") : k}">${k}</button>` : "<span></span>"))
    .join("");
}

function paintDots() {
  $$("#pinDots i").forEach((d, i) => d.classList.toggle("on", i < pin.length));
}

function setError(msg) { $("#pinError").textContent = msg; }

function shake() {
  const card = $("#lockCard");
  card.classList.remove("shake");
  void card.offsetWidth;
  card.classList.add("shake");
}

function greet() {
  const h = new Date().getHours();
  $("#greet").textContent = h < 11 ? t("lock.morning") : h < 17 ? t("lock.afternoon") : t("lock.evening");
}

function tick() {
  const now = new Date();
  $("#lockClock").textContent = now.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  $("#lockDate").textContent = now.toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" });
}

/* ---------- state ---------- */
function selectUser(id) {
  selected = id ? STAFF.find((s) => s.id === id) ?? null : null;
  pin = "";
  paintDots();
  setError("");
  const isPin = !!selected;
  $("#lockUsers").hidden = isPin;
  $("#pinArea").hidden = !isPin;
  $("#lockBack").hidden = !isPin;
  $("#lockTitle").textContent = isPin ? t("lock.hello", { name: selected.name }) : t("lock.pickUser");
  $("#lockSub").textContent = isPin ? t("lock.enterPin") : t("lock.tapName");
}

function startCooldown() {
  cooldownUntil = Date.now() + COOLDOWN_S * 1000;
  $("#keypad").classList.add("is-cooling");
  const update = () => {
    const left = Math.ceil((cooldownUntil - Date.now()) / 1000);
    if (left <= 0) {
      clearInterval(cooldownTimer);
      cooldownTimer = null;
      $("#keypad").classList.remove("is-cooling");
      setError(t("lock.retry"));
      return;
    }
    setError(t("lock.cooling", { s: left }));
  };
  update();
  cooldownTimer = setInterval(update, 250);
}

const coolingDown = () => Date.now() < cooldownUntil;

/* ---------- input ---------- */
function pushDigit(d) {
  if (!selected || coolingDown() || pin.length >= 4) return;
  pin += d;
  paintDots();
  if (pin.length === 4) verify();
}

function backspace() {
  if (!selected || coolingDown()) return;
  pin = pin.slice(0, -1);
  paintDots();
}

async function verify() {
  const who = await auth.login(pin, selected.id);
  pin = "";
  paintDots();
  if (who) {
    fails = 0;
    setError("");
    onUnlock();
    return;
  }
  fails += 1;
  shake();
  if (fails >= MAX_TRIES) {
    fails = 0;
    startCooldown();
  } else {
    setError(t("lock.wrongPin", { n: MAX_TRIES - fails }));
  }
}

/* ---------- public ---------- */
export function initLock({ onUnlock: unlockCb }) {
  onUnlock = unlockCb;
  renderUsers();
  renderKeypad();
  selectUser(null);
  greet();
  tick();
  setInterval(tick, 1000);
  bindThemeButtons();

  // language switch: re-draw the text this screen builds in code
  onLangChange(() => {
    applyI18n($("#lockScreen"));
    renderUsers();
    renderKeypad();
    selectUser(selected?.id ?? null);
    greet();
    tick();
  });

  $("#lockUsers").addEventListener("click", (e) => {
    const id = e.target.closest(".user-chip")?.dataset.id;
    if (id) selectUser(id);
  });
  $("#keypad").addEventListener("click", (e) => {
    const k = e.target.closest("button")?.dataset.k;
    if (k === "⌫") backspace();
    else if (k) pushDigit(k);
  });
  $("#lockBack").onclick = () => selectUser(null);

  // physical keyboard (incl. IME / numpad, see earlier fix)
  window.addEventListener("keydown", (e) => {
    if ($("#lockScreen").hidden) return;
    if (e.key === "Escape") { selectUser(null); return; }
    const fromCode = /^(?:Digit|Numpad)(\d)$/.exec(e.code ?? "");
    const digit = /^\d$/.test(e.key) ? e.key : fromCode?.[1];
    if (digit !== undefined) pushDigit(digit);
    else if (e.key === "Backspace" || e.code === "Backspace") backspace();
    else return;
    e.preventDefault();
  });

  // every time the app locks again, start from the user list
  auth.onChange((u) => { if (!u) selectUser(null); });
}
