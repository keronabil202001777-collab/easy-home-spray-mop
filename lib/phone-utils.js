/**
 * Shared Egyptian phone number normalization helpers.
 */

const ARABIC_INDIC_MAP = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9'
};

/**
 * Convert Arabic-Indic digits to ASCII Western digits.
 */
function toWesternDigits(input) {
  return String(input || '').replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_INDIC_MAP[ch] || ch);
}

/**
 * Strip non-digits and normalize Egyptian mobile numbers to 10-digit core (e.g. 10xxxxxxxx).
 */
function normalizeEgyptCore(phone) {
  const digits = toWesternDigits(phone).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('20') && digits.length >= 12) return digits.slice(2, 12);
  if (digits.startsWith('0') && digits.length >= 11) return digits.slice(1, 11);
  return digits.slice(-10);
}

/**
 * Normalize to 201xxxxxxxxx (for Meta CAPI and wa.me links).
 */
function toEgyptIntl(phone) {
  const core = normalizeEgyptCore(phone);
  if (!core) return '';
  return `20${core}`;
}

/**
 * Normalize to local 01xxxxxxxxx format.
 */
function toEgyptLocal(phone) {
  const core = normalizeEgyptCore(phone);
  if (!core) return '';
  return `0${core}`;
}

/**
 * Validate Egyptian mobile number (010, 011, 012, 015 + 8 digits).
 */
function isValidEgyptPhone(phone) {
  const local = toEgyptLocal(phone);
  return /^01[0125]\d{8}$/.test(local);
}

module.exports = {
  toWesternDigits,
  normalizeEgyptCore,
  toEgyptIntl,
  toEgyptLocal,
  isValidEgyptPhone
};
