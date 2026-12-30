/* ==========================================================
   PROMPTPAY — builds an amount-specific EMVCo QR payload.
   Every bank app in Thailand can scan it and pay into the one
   receiving account set in config.js.
   ========================================================== */

const tag = (id, value) => id + String(value.length).padStart(2, "0") + value;

/* CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) */
function crc16(str) {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/* Accepts phone (0812345678), national ID (13 digits) or e-Wallet ID (15 digits) */
function targetField(raw) {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10 && digits.startsWith("0")) {
    return { subTag: "01", value: "0066" + digits.slice(1) }; // mobile
  }
  if (digits.length === 13) return { subTag: "02", value: digits }; // national ID / tax ID
  return { subTag: "03", value: digits }; // e-Wallet
}

export function promptPayPayload({ target, amount, merchantName, merchantCity }) {
  const t = targetField(target);
  const merchantInfo = tag("00", "A000000677010111") + tag(t.subTag, t.value);
  let body =
    tag("00", "01") +                      // payload format
    tag("01", "12") +                      // dynamic QR (amount per transaction)
    tag("29", merchantInfo) +              // PromptPay merchant account
    tag("53", "764") +                     // THB
    tag("54", amount.toFixed(2)) +         // amount
    tag("58", "TH") +
    tag("59", merchantName.slice(0, 25)) +
    tag("60", merchantCity.slice(0, 15));
  body += "6304";                          // CRC tag + length, value appended next
  return body + crc16(body);
}
