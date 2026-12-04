const { normalizeEgyptCore } = require('./phone-utils');
const { fetchSheetRows } = require('./google-sheets');

let cachedRows = null;
let cachedAt = 0;
const CACHE_TTL_MS = 3 * 60 * 1000;

/**
 * Check recent Google Sheet rows for a matching Egyptian phone number.
 * Uses a 3-minute in-memory cache so checkout stays fast.
 */
async function checkDuplicatePhone(phone) {
  const targetCore = normalizeEgyptCore(phone);
  if (!targetCore || !process.env.GOOGLE_SCRIPT_URL) {
    return { isDuplicate: false };
  }

  const now = Date.now();
  if (!cachedRows || now - cachedAt > CACHE_TTL_MS) {
    const startRow = parseInt(process.env.DEFAULT_START_ROW || '2', 10);
    const res = await fetchSheetRows(startRow);
    if (res.success) {
      cachedRows = res.rows;
      cachedAt = now;
    }
  }

  if (!Array.isArray(cachedRows)) {
    return { isDuplicate: false };
  }

  const match = cachedRows.find((row) => {
    const rowCore = normalizeEgyptCore(row['Phone'] || row['Phone Number'] || row.phone || row['Alt Phone'] || '');
    return rowCore && rowCore === targetCore;
  });

  if (match) {
    return { isDuplicate: true, previousOrder: match };
  }
  return { isDuplicate: false };
}

function invalidateDuplicateCache() {
  cachedRows = null;
  cachedAt = 0;
}

module.exports = {
  checkDuplicatePhone,
  invalidateDuplicateCache
};
