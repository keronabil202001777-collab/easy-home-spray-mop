const BASE_URL = (process.env.FULFILLMENT_API_URL || 'https://fullfillment.site-pocket.com/api/v1').trim().replace(/\/+$/, '');
const DEFAULT_PRODUCT_NAME = (process.env.FULFILLMENT_PRODUCT_NAME || 'مساحة رشاش').trim();
const LOW_STOCK_THRESHOLD = parseInt(process.env.LOW_STOCK_THRESHOLD || '10', 10) || 10;

function getApiKey() {
  return String(process.env.FULFILLMENT_API_KEY || '').trim();
}

function normalizeEgyptPhoneLocal(raw) {
  const digits = String(raw || '').replace(/[^\d]/g, '');
  if (digits.startsWith('20') && digits.length >= 12) return '0' + digits.slice(2, 12);
  if (digits.length === 10 && digits.startsWith('1')) return '0' + digits;
  if (digits.startsWith('0') && digits.length >= 11) return digits.slice(0, 11);
  return digits;
}

function getCairoDateString(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(d);
  const get = (t) => (parts.find((p) => p.type === t) || {}).value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function parseNumeric(val, fallback = 0) {
  if (typeof val === 'number' && !Number.isNaN(val)) return val;
  const n = parseFloat(String(val ?? '').replace(/[^\d.-]/g, ''));
  return Number.isNaN(n) ? fallback : n;
}

async function fulfillmentFetch(path, options = {}) {
  const apiKey = getApiKey();
  if (!apiKey) {
    return { ok: false, status: 0, reason: 'FULFILLMENT_API_KEY missing' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs || 10000);

  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      method: options.method || 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(options.body ? { 'Content-Type': 'application/json' } : {})
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal
    });

    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }

    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 0, reason: err.message };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Send a COD order to the fulfillment system (POST /api/v1/orders).
 */
async function sendOrderToFulfillment(order) {
  const apiKey = getApiKey();
  if (!apiKey) {
    console.warn('[Fulfillment] FULFILLMENT_API_KEY not configured; skipping.');
    return { success: false, reason: 'FULFILLMENT_API_KEY missing' };
  }

  const qty = Math.max(1, parseInt(order.quantity || 1, 10) || 1);
  const totalCost = parseNumeric(order.totalCost, qty === 2 ? 790 : qty === 1 ? 450 : 790 + (qty - 2) * 395);
  const shipping = parseNumeric(order.shippingCost, 0);
  const unitPrice = Math.round(((totalCost - shipping) / qty) * 100) / 100;
  const productName = String(order.fulfillmentProductName || DEFAULT_PRODUCT_NAME).trim() || 'مساحة رشاش';
  const orderId = String(order.orderId || order.customerReference || `SM-${Date.now().toString().slice(-8)}`).trim();

  const noteParts = [];
  if (order.note) noteParts.push(String(order.note).trim());
  if (order.webpageModel) noteParts.push(`Source: ${order.webpageModel}`);
  if (order.adset) noteParts.push(`Adset: ${order.adset}`);

  const payload = {
    orderId,
    name: String(order.name || 'عميل').trim(),
    phone: normalizeEgyptPhoneLocal(order.phone),
    phone2: order.phone2 ? normalizeEgyptPhoneLocal(order.phone2) : '',
    city: String(order.city || 'غير محدد').trim(),
    address: String(order.address || order.city || 'غير محدد').trim(),
    note: noteParts.join(' | '),
    items: [
      {
        name: productName,
        quantity: qty,
        price: unitPrice,
        option: `${qty} قطعة`,
        sku: order.sku || 'SM-001'
      }
    ],
    shipping,
    total: totalCost
  };

  const res = await fulfillmentFetch('/orders', {
    method: 'POST',
    body: payload,
    timeoutMs: 12000
  });

  if (res.status === 201 || (res.ok && res.data?.ok)) {
    return {
      success: true,
      duplicate: Boolean(res.data?.duplicate),
      orderNumber: res.data?.orderNumber || res.data?.order?.orderNumber || orderId,
      data: res.data
    };
  }

  if (res.status === 200 && res.data?.duplicate) {
    return {
      success: true,
      duplicate: true,
      orderNumber: res.data?.orderNumber || orderId,
      data: res.data
    };
  }

  const errDetail =
    res.data?.error ||
    res.data?.message ||
    (Array.isArray(res.data?.details) ? res.data.details.join(', ') : res.data?.details) ||
    res.reason ||
    `HTTP ${res.status}`;

  console.error('[Fulfillment] sendOrderToFulfillment failed:', res.status, errDetail);
  return {
    success: false,
    status: res.status,
    reason: String(errDetail),
    data: res.data
  };
}

/**
 * Fetch live stock per product (GET /api/v1/stock).
 */
async function getFulfillmentStock() {
  const res = await fulfillmentFetch('/stock', { method: 'GET', timeoutMs: 10000 });
  if (!res.ok) {
    return {
      success: false,
      status: res.status,
      reason: res.data?.error || res.data?.message || res.reason || `HTTP ${res.status}`,
      products: []
    };
  }
  const products = Array.isArray(res.data?.products)
    ? res.data.products
    : (Array.isArray(res.data) ? res.data : []);
  return {
    success: true,
    generatedAt: res.data?.generatedAt || '',
    count: res.data?.count ?? products.length,
    products
  };
}

/**
 * Extract normalized stock numbers from a product item returned by /api/v1/stock.
 */
function normalizeStockItem(item) {
  const name = item.name || item.productName || item.product || 'منتج غير مسمى';
  const arrived = parseNumeric(item.arrived ?? item.received ?? item.in ?? item.stockIn ?? item.totalIn, 0);
  const shipped = parseNumeric(item.shipped ?? item.out ?? item.stockOut ?? item.dispatched ?? item.sold, 0);
  const returned = parseNumeric(item.returned ?? item.returns ?? item.returnIn, 0);
  const remaining = parseNumeric(
    item.remaining ?? item.available ?? item.left ?? item.current ?? item.balance ?? item.stock,
    Math.max(0, arrived - shipped + returned)
  );
  return { name, arrived, shipped, returned, remaining };
}

/**
 * Find products whose remaining stock is at or below threshold (default 10).
 */
function getLowStockProducts(stockRes, threshold = LOW_STOCK_THRESHOLD) {
  if (!stockRes || !stockRes.success || !Array.isArray(stockRes.products)) return [];
  return stockRes.products
    .map(normalizeStockItem)
    .filter((p) => p.remaining <= threshold);
}

/**
 * Build a Telegram HTML warning message if any stocked product is <= threshold.
 */
function formatLowStockAlert(lowProducts, threshold = LOW_STOCK_THRESHOLD) {
  if (!Array.isArray(lowProducts) || lowProducts.length === 0) return '';
  const lines = [
    `🚨 <b>تنبيه نقص مخزون (Low Stock Alert ≤ ${threshold} قطعة)</b>`,
    `━━━━━━━━━━━━━━`
  ];
  for (const p of lowProducts) {
    const icon = p.remaining <= 0 ? '🔴' : p.remaining <= 5 ? '🟠' : '🟡';
    lines.push(
      `${icon} <b>${escapeHtml(p.name)}</b>\n` +
      `   • المتبقي: <b>${p.remaining}</b> قطعة\n` +
      `   • وصل المخزن: ${p.arrived} | خرج: ${p.shipped} | مرتجع: ${p.returned}`
    );
  }
  lines.push(`━━━━━━━━━━━━━━`);
  lines.push(`📦 راجع المورد لتزويد الاستوك قبل النفاد.`);
  return lines.join('\n');
}

/**
 * Format /stock Telegram report.
 */
function formatStockReport(stockRes) {
  if (!stockRes || !stockRes.success) {
    return `⚠️ تعذر قراءة الاستوك من سيستم الشحن: ${escapeHtml(stockRes?.reason || 'خطأ غير معروف')}`;
  }
  if (!stockRes.products || stockRes.products.length === 0) {
    return `📦 <b>تقرير المخزون (Stock)</b>\n━━━━━━━━━━━━━━\nلا توجد منتجات مسجلة في المخزن حتى الآن (0 منتجات).`;
  }

  const lines = [`📦 <b>تقرير المخزون الحالي (Stock)</b>`, `━━━━━━━━━━━━━━`];
  for (const raw of stockRes.products) {
    const p = normalizeStockItem(raw);
    const badge = p.remaining <= LOW_STOCK_THRESHOLD ? ' ⚠️ <b>(منخفض!)</b>' : ' ✅';
    lines.push(
      `🔹 <b>${escapeHtml(p.name)}</b>${badge}\n` +
      `   📥 وصل: <b>${p.arrived}</b> | 📤 خرج: <b>${p.shipped}</b> | ↩️ مرتجع: <b>${p.returned}</b>\n` +
      `   🏷️ الفاضل: <b>${p.remaining}</b> قطعة`
    );
  }
  lines.push(`━━━━━━━━━━━━━━`);
  lines.push(`🔔 تنبيه تلقائي عند وصول أي منتج إلى <b>${LOW_STOCK_THRESHOLD} قطع أو أقل</b>.`);
  return lines.join('\n');
}

/**
 * Parse arguments for /confirmation command.
 * Examples:
 * - "" -> last 7 days
 * - "today" / "اليوم" -> today only
 * - "30" -> last 30 days
 * - "2026-12-01 2026-12-15" -> custom range
 */
function parseConfirmationArgs(argText = '') {
  const raw = String(argText || '').trim();
  const today = getCairoDateString(0);

  if (!raw) {
    return { from: getCairoDateString(-6), to: today, label: 'آخر 7 أيام' };
  }

  if (/^(today|اليوم|النهاردة|النهارده)$/i.test(raw)) {
    return { from: today, to: today, label: 'اليوم' };
  }

  if (/^\d{1,3}$/.test(raw)) {
    const days = Math.max(1, Math.min(365, parseInt(raw, 10)));
    return { from: getCairoDateString(-(days - 1)), to: today, label: `آخر ${days} يوم` };
  }

  const dateMatches = raw.match(/\d{4}-\d{2}-\d{2}/g);
  if (dateMatches && dateMatches.length >= 2) {
    return { from: dateMatches[0], to: dateMatches[1], label: `${dateMatches[0]} → ${dateMatches[1]}` };
  }
  if (dateMatches && dateMatches.length === 1) {
    return { from: dateMatches[0], to: today, label: `من ${dateMatches[0]} حتى اليوم` };
  }

  return { from: getCairoDateString(-6), to: today, label: 'آخر 7 أيام' };
}

/**
 * Fetch confirmation & delivery stats (GET /api/v1/confirmations?from=...&to=...).
 */
async function getFulfillmentConfirmations(fromDate, toDate) {
  const from = fromDate || getCairoDateString(-6);
  const to = toDate || getCairoDateString(0);
  const res = await fulfillmentFetch(
    `/confirmations?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    { method: 'GET', timeoutMs: 10000 }
  );

  if (!res.ok) {
    return {
      success: false,
      status: res.status,
      reason: res.data?.error || res.data?.message || res.reason || `HTTP ${res.status}`
    };
  }

  return {
    success: true,
    from,
    to,
    data: res.data || {}
  };
}

function fmtRate(val) {
  const n = parseNumeric(val, 0);
  return `${Number.isInteger(n) ? n : n.toFixed(1)}%`;
}

/**
 * Format /confirmation Telegram report.
 */
function formatConfirmationsReport(confRes, label = '') {
  if (!confRes || !confRes.success) {
    return `⚠️ تعذر قراءة نسب التأكيد والتوصيل: ${escapeHtml(confRes?.reason || 'خطأ غير معروف')}`;
  }

  const d = confRes.data || {};
  const range = d.range || { from: confRes.from, to: confRes.to };
  const t = d.totals || {};
  const today = d.today || null;
  const products = Array.isArray(d.products) ? d.products : [];

  const lines = [
    `📊 <b>تقرير التأكيد والتوصيل${label ? ` (${escapeHtml(label)})` : ''}</b>`,
    `📅 <b>الفترة:</b> ${escapeHtml(range.from)} ← ${escapeHtml(range.to)}`,
    `━━━━━━━━━━━━━━`,
    `📦 <b>الإجمالي:</b> ${t.orders ?? 0} أوردر (${t.pieces ?? 0} قطعة)`,
    `✅ <b>المؤكّد:</b> ${t.confirmed ?? 0} | ⏳ <b>معلّق:</b> ${t.pending ?? 0}`,
    `📈 <b>نسبة التأكيد:</b> <b>${fmtRate(t.confirmationRate)}</b>`,
    `🚚 <b>تم التوصيل:</b> ${t.delivered ?? 0} | 🛣️ <b>في الطريق:</b> ${t.inTransit ?? 0} | ↩️ <b>مرتجع:</b> ${t.returned ?? 0}`,
    `🎯 <b>نسبة التوصيل:</b> <b>${fmtRate(t.deliveryRate)}</b>`
  ];

  if (today && today.date) {
    lines.push(`━━━━━━━━━━━━━━`);
    lines.push(
      `☀️ <b>اليوم (${escapeHtml(today.date)}):</b> ` +
      `${today.orders ?? 0} أوردر | مؤكّد: ${today.confirmed ?? 0} (${fmtRate(today.confirmationRate)}) | متسلّم: ${today.delivered ?? 0}`
    );
  }

  if (products.length > 0) {
    lines.push(`━━━━━━━━━━━━━━`);
    lines.push(`🏷️ <b>حسب المنتج:</b>`);
    for (const p of products) {
      const pName = p.product || p.name || p.productName || 'منتج';
      lines.push(
        `• <b>${escapeHtml(pName)}</b>: ${p.orders ?? 0} أوردر | تأكيد ${fmtRate(p.confirmationRate)} (${p.confirmed ?? 0}) | توصيل ${fmtRate(p.deliveryRate)} (${p.delivered ?? 0}) | مرتجع ${p.returned ?? 0}`
      );
    }
  } else {
    lines.push(`━━━━━━━━━━━━━━`);
    lines.push(`ℹ️ لا توجد أوردرات مسجلة في هذه الفترة حتى الآن.`);
  }

  return lines.join('\n');
}

module.exports = {
  DEFAULT_PRODUCT_NAME,
  LOW_STOCK_THRESHOLD,
  getCairoDateString,
  sendOrderToFulfillment,
  getFulfillmentStock,
  getLowStockProducts,
  formatLowStockAlert,
  formatStockReport,
  parseConfirmationArgs,
  getFulfillmentConfirmations,
  formatConfirmationsReport
};
