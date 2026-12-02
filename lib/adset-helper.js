const fs = require('fs');
const path = require('path');

let cachedAdsets = null;

function loadAdsets() {
  if (cachedAdsets) return cachedAdsets;
  try {
    const filePath = path.join(process.cwd(), 'adsets-config.json');
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        cachedAdsets = parsed;
        return cachedAdsets;
      }
    }
  } catch (err) {
    console.warn('[AdsetHelper] Failed to load adsets-config.json:', err.message);
  }
  cachedAdsets = [];
  return cachedAdsets;
}

/**
 * Resolve numeric Meta adset ID to a friendly campaign/adset name.
 */
function resolveAdsetName(rawAdset) {
  const val = String(rawAdset || '').trim();
  if (!val || val === 'غير محدد' || val === 'Organic') return val || 'Organic';
  const list = loadAdsets();
  const match = list.find((item) => String(item.id).trim() === val);
  return match && match.name ? match.name : val;
}

module.exports = { resolveAdsetName };
