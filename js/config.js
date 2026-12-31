/* ==========================================================
   CONFIG — edit this file to customise the shop.
   Nothing secret lives here: PIN hashes are checked in the
   browser for the MVP only. Move auth to the server before
   going live (see README).
   ========================================================== */

/* Queue label shown to customers: ILL01, ILL02, … (prefix + 2-digit number) */
export const QUEUE_PREFIX = "ILL";
export function fmtQueue(n) {
  return QUEUE_PREFIX + String(n).padStart(2, "0");
}

export const SHOP = {
  name: "Il Tiramisù",         // shown in the top bar and receipts
  subtitle: "Coffee & Patisserie",
  logo: "assets/logo-full.png",  // full logo (lock screen)
  logoMark: "assets/logo-mark.png", // symbol only (sidebar, browser icon)
  currency: "THB",
  emoji: "☕",
  // PromptPay receiving account — ONE account for all QR payments
  promptpay: {
    target: "0812345678",       // phone number, national ID, or e-Wallet ID
    merchantName: "SHOP NAME",  // up to 25 chars, uppercase recommended
    merchantCity: "NAKHON SI THAMMARAT",
  },
};

/* Menu categories. `label` is Thai; add label_en / label_it for other languages. */
export const CATEGORIES = [
  { id: "coffee", label: "กาแฟ", label_en: "Coffee", label_it: "Caffè" },
  { id: "tea", label: "ชา & เครื่องดื่ม", label_en: "Tea & drinks", label_it: "Tè e bevande" },
  { id: "dessert", label: "ของหวาน", label_en: "Desserts", label_it: "Dolci" },
  { id: "pizza", label: "พิซซ่า", label_en: "Pizza", label_it: "Pizza" },
];

/* Menu. `cat` must match a key in CATEGORIES. `price` in baht.
   name_en / name_it are optional translations shown in those languages. */
export const MENU = [
  { id: "m1", cat: "coffee", name: "อเมริกาโน่", name_en: "Americano", name_it: "Americano", price: 55, emoji: "☕" },
  { id: "m2", cat: "coffee", name: "ลาเต้", name_en: "Latte", name_it: "Latte", price: 65, emoji: "🥛", options: ["เย็น", "ร้อน"] },
  { id: "m3", cat: "coffee", name: "คาปูชิโน่", name_en: "Cappuccino", name_it: "Cappuccino", price: 65, emoji: "☕" },
  { id: "m4", cat: "tea", name: "ชาเขียวมัทฉะ", name_en: "Matcha green tea", name_it: "Tè verde matcha", price: 70, emoji: "🍵" },
  { id: "m5", cat: "tea", name: "โซดามะนาว", name_en: "Lemon soda", name_it: "Soda al limone", price: 45, emoji: "🍋" },
  { id: "m6", cat: "dessert", name: "บราวนี่", name_en: "Brownie", name_it: "Brownie", price: 60, emoji: "🍫" },
  { id: "m7", cat: "dessert", name: "ชีสเค้ก", name_en: "Cheesecake", name_it: "Cheesecake", price: 85, emoji: "🍰" },
  { id: "m8", cat: "pizza", name: "มาร์เกริตา 9 นิ้ว", name_en: "Margherita 9\"", name_it: "Margherita 22 cm", price: 179, emoji: "🍕", badge: "ขายดี", badge_en: "Best seller", badge_it: "Più venduto" },
  { id: "m9", cat: "pizza", name: "เปปเปอโรนี 9 นิ้ว", name_en: "Pepperoni 9\"", name_it: "Pepperoni 22 cm", price: 199, emoji: "🍕" },
];

/* Staff & roles. `pinHash` = SHA-256 hex of the PIN (see README).
   Owner sees money/reports; staff can only sell. */
export const STAFF = [
  // PIN 1234 (owner) — REPLACE before use
  { id: "owner", name: "เจ้าของ", role: "owner", pinHash: "03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4" },
  // PIN 0000 (staff) — REPLACE before use
  { id: "s1", name: "พนักงาน 1", role: "staff", pinHash: "9af15b336e6a9619928537df30b2e6a2376569fcf9d7e773eccede65606529a0" },
];

/* Role permissions — the single place to change who can do what */
/* Roles, highest to lowest: admin > owner (เจ้าของร้าน) > staff */
export const PERMISSIONS = {
  admin: { sell: true, manageEvents: true, voidUnpaid: true, refund: true, editMenu: true, viewReports: true, closeDay: true, manageStaff: true, manageAdmins: true, viewAudit: true },
  owner: { sell: true, manageEvents: true, voidUnpaid: true, refund: true, editMenu: true, viewReports: true, closeDay: true, manageStaff: true, manageAdmins: false, viewAudit: false },
  // staff: can open/close events and cancel unpaid orders, but cannot refund paid orders or see money reports
  staff: { sell: true, manageEvents: true, voidUnpaid: true, refund: false, editMenu: false, viewReports: false, closeDay: true, manageStaff: false, manageAdmins: false, viewAudit: false },
};

export const AUTO_LOCK_MS = 3 * 60 * 1000; // lock the screen after 3 min idle

/* Loyalty: stamps per cup bought, and what a full card gets you. Edit here. */
export const STAMP_RULE = { perCup: 1, rewardAt: 10 };
