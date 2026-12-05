const { toEgyptLocal } = require('./phone-utils');
const { resolveAdsetName } = require('./adset-helper');

const PRODUCT_NAME_AR = 'الموب الرشّاشة (Spray Mop) - Easy Home';
const TARGET_TAB = 'Spray_Mop';
const TARGET_KEY = 'spray_mop';

/**
 * Format Date in Africa/Cairo timezone as YYYY-MM-DD hh:mm AM/PM.
 */
function formatCairoDateTime12h(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).formatToParts(date);

  const get = (type) => (parts.find((p) => p.type === type) || {}).value || '';
  const dayPeriod = get('dayPeriod').toUpperCase();
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')} ${dayPeriod}`;
}

/**
 * Extract numeric EGP amount from strings like "790 ج.م" or numbers.
 */
function parseNumericCost(val, def = 0) {
  if (typeof val === 'number' && !Number.isNaN(val)) return val;
  const num = parseFloat(String(val || '').replace(/[^\d.]/g, ''));
  return Number.isNaN(num) ? def : num;
}

/**
 * Fetch rows from the Spray_Mop tab in the multi-tab Google Apps Script.
 */
async function fetchSheetRows(startRow = parseInt(process.env.DEFAULT_START_ROW || '2', 10)) {
  const scriptUrl = process.env.GOOGLE_SCRIPT_URL;
  if (!scriptUrl) {
    console.warn('[GoogleSheets] GOOGLE_SCRIPT_URL not configured.');
    return { success: false, rows: [], reason: 'GOOGLE_SCRIPT_URL missing' };
  }

  const sep = scriptUrl.includes('?') ? '&' : '?';
  const url = `${scriptUrl}${sep}action=getOrders&target=${TARGET_KEY}&startRow=${encodeURIComponent(startRow)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch(url, { method: 'GET', signal: controller.signal });
    const data = await res.json();
    if (Array.isArray(data)) {
      return { success: true, rows: data };
    }
    if (data && Array.isArray(data.rows)) {
      return { success: true, rows: data.rows };
    }
    return { success: true, rows: [] };
  } catch (err) {
    console.error('[GoogleSheets] fetchSheetRows failed:', err.message);
    return { success: false, rows: [], reason: err.message };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Sync an order (create or update) to the Spray_Mop tab via Apps Script Web App.
 */
async function syncOrderToGoogleSheets(order, isUpdate = false) {
  const scriptUrl = process.env.GOOGLE_SCRIPT_URL;
  if (!scriptUrl) {
    console.warn('[GoogleSheets] GOOGLE_SCRIPT_URL not set; skipping sync.');
    return { success: false, reason: 'GOOGLE_SCRIPT_URL missing' };
  }

  let payload;
  if (isUpdate) {
    payload = {
      targetTab: TARGET_TAB,
      target: TARGET_KEY,
      orderId: order.customerReference || order.orderId || '',
      paymentStatus: order.paymentStatus || 'Paid',
      phone: toEgyptLocal(order.phone)
    };
  } else {
    const qty = parseInt(order.quantity || 1, 10);
    const totalCost = parseNumericCost(order.totalCost, 0);
    const shippingCost = parseNumericCost(order.shippingCost, 0);
    let meta = {};
    try {
      meta = typeof order.metadata === 'string' && order.metadata.startsWith('{')
        ? JSON.parse(order.metadata)
        : {};
    } catch {
      meta = {};
    }

    payload = {
      targetTab: TARGET_TAB,
      target: TARGET_KEY,
      orderId: order.customerReference || order.orderId || `SM-${Date.now().toString().slice(-8)}`,
      webpageModel: order.webpageModel || 'AI Funnel',
      paymentStatus: order.paymentStatus || 'COD',
      name: order.name || '',
      phone: toEgyptLocal(order.phone),
      city: order.city || '',
      address: order.address || '',
      quantity: qty,
      totalCost: totalCost,
      shippingCost: shippingCost,
      productName: order.productName || PRODUCT_NAME_AR,
      adset: resolveAdsetName(order.adset),
      utmSource: meta.utm_source || '',
      utmCampaign: meta.utm_campaign || '',
      force: true
    };
  }

  try {
    const res = await fetch(scriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const text = await res.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }
    return { success: res.ok && parsed?.status !== 'error', data: parsed };
  } catch (err) {
    console.error('[GoogleSheets] syncOrderToGoogleSheets failed:', err.message);
    return { success: false, reason: err.message };
  }
}

module.exports = {
  PRODUCT_NAME_AR,
  TARGET_TAB,
  formatCairoDateTime12h,
  parseNumericCost,
  fetchSheetRows,
  syncOrderToGoogleSheets
};
