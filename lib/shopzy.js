const { toEgyptLocal } = require('./phone-utils');

const DEFAULT_BASE_URL = 'https://shopzy.vip/api/vendor/v1';
const DEFAULT_PRODUCT_SKU = '17965566576b154771c1ff7';

/**
 * Normalize Arabic/English governorate text for reliable lookup.
 */
function normalizeGovKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ');
}

const GOVERNORATES = [
  { id: 1, name: 'Cairo', aliases: ['القاهره', 'قاهره', 'cairo'] },
  { id: 2, name: 'Giza', aliases: ['الجيزه', 'جيزه', 'giza'] },
  { id: 3, name: 'Alexandria', aliases: ['الاسكندريه', 'اسكندريه', 'alexandria', 'alex'] },
  { id: 4, name: 'Matrouh', aliases: ['مطروح', 'مرسي مطروح', 'matrouh', 'marsa matrouh'] },
  { id: 5, name: 'Qalyubia', aliases: ['القليوبيه', 'قليوبيه', 'بنها', 'qalyubia', 'qalyubiya'] },
  { id: 6, name: 'Dakahlia', aliases: ['الدقهليه', 'دقهليه', 'المنصوره', 'dakahlia'] },
  { id: 7, name: 'Al Sharqia', aliases: ['الشرقيه', 'شرقيه', 'الزقازيق', 'al sharqia', 'sharqia', 'sharkia'] },
  { id: 8, name: 'Gharbia', aliases: ['الغربيه', 'غربيه', 'طنطا', 'gharbia'] },
  { id: 9, name: 'Menofia', aliases: ['المنوفيه', 'منوفيه', 'شبين الكوم', 'menofia', 'monufia'] },
  { id: 10, name: 'Kafr El Sheikh', aliases: ['كفر الشيخ', 'kafr el sheikh', 'kafr el-sheikh'] },
  { id: 11, name: 'Beheira', aliases: ['البحيره', 'بحيره', 'دمنهور', 'beheira'] },
  { id: 12, name: 'Damietta', aliases: ['دمياط', 'damietta'] },
  { id: 13, name: 'Suez', aliases: ['السويس', 'سويس', 'suez'] },
  { id: 14, name: 'Ismailia', aliases: ['الاسماعيليه', 'اسماعيليه', 'ismailia'] },
  { id: 15, name: 'Port Said', aliases: ['بور سعيد', 'بورسعيد', 'port said', 'portsaid'] },
  { id: 16, name: 'Beni Suef', aliases: ['بني سويف', 'beni suef'] },
  { id: 17, name: 'Faiyum', aliases: ['الفيوم', 'فيوم', 'faiyum', 'fayoum'] },
  { id: 18, name: 'Assiut', aliases: ['اسيوط', 'assiut', 'asyut'] },
  { id: 19, name: 'Sohag', aliases: ['سوهاج', 'sohag'] },
  { id: 20, name: 'Minya', aliases: ['المنيا', 'منيا', 'minya'] },
  { id: 21, name: 'Qena', aliases: ['قنا', 'qena'] },
  { id: 22, name: 'Luxor', aliases: ['الاقصر', 'اقصر', 'luxor'] },
  { id: 23, name: 'Aswan', aliases: ['اسوان', 'aswan'] },
  { id: 24, name: 'New Valley', aliases: ['الوادي الجديد', 'الخارجه', 'new valley'] },
  { id: 25, name: 'Red Sea', aliases: ['البحر الاحمر', 'الغردقه', 'red sea'] },
  { id: 26, name: 'North Sinai', aliases: ['شمال سيناء', 'العريش', 'north sinai'] },
  { id: 27, name: 'South Sinai', aliases: ['جنوب سيناء', 'شرم الشيخ', 'الطور', 'south sinai'] },
  { id: 45, name: 'ضواحي الجيزة', aliases: ['ضواحي الجيزه'] },
  { id: 46, name: 'ضواحي القاهرة', aliases: ['ضواحي القاهره'] }
];

const GOV_LOOKUP = new Map();
for (const g of GOVERNORATES) {
  for (const alias of g.aliases) {
    GOV_LOOKUP.set(normalizeGovKey(alias), { governorate_id: g.id, governorate: g.name });
  }
}

/**
 * Resolve a customer's governorate input (Arabic or English) to Shopzy's ID and name.
 */
function resolveGovernorate(cityInput) {
  const raw = String(cityInput || '').trim();
  if (!raw || raw === 'غير محدد') return null;

  const normalized = normalizeGovKey(raw);
  const direct = GOV_LOOKUP.get(normalized);
  if (direct) return direct;

  for (const [alias, target] of GOV_LOOKUP.entries()) {
    if (normalized.includes(alias) || alias.includes(normalized)) {
      return target;
    }
  }

  return { governorate: raw };
}

/**
 * Send an order to Shopzy Vendor API v1 (`POST /orders`).
 * Follows Vendor API v1 Postman specification:
 * - Bearer token auth
 * - `reference` for idempotency
 * - `shipping` + real unit `price` (no `total` field)
 * - No `variant` field for products without variants (`has_variants: false`)
 */
function cleanEnv(value, fallback = '') {
  const cleaned = String(value || '').replace(/^\uFEFF/, '').trim();
  return cleaned || fallback;
}

async function createShopzyOrder(order) {
  const token = cleanEnv(process.env.SHOPZY_API_TOKEN);
  if (!token) {
    console.warn('[Shopzy] SHOPZY_API_TOKEN not configured; skipping sync.');
    return { success: false, reason: 'SHOPZY_API_TOKEN missing' };
  }

  const baseUrl = cleanEnv(process.env.SHOPZY_BASE_URL, DEFAULT_BASE_URL).replace(/\/+$/, '');
  const productSku = cleanEnv(process.env.SHOPZY_PRODUCT_SKU, DEFAULT_PRODUCT_SKU);

  const name = String(order.name || '').trim();
  const phone = toEgyptLocal(order.phone || '');
  const address = String(order.address || '').trim();
  const gov = resolveGovernorate(order.city);

  if (!name || !phone) {
    return { success: false, reason: 'بيانات الاسم أو الموبايل غير مكتملة' };
  }
  if (!gov) {
    return { success: false, reason: 'المحافظة غير محددة' };
  }
  if (!address || address === 'غير محدد') {
    return { success: false, reason: 'العنوان غير محدد' };
  }

  const quantity = Math.max(1, parseInt(order.quantity || '1', 10) || 1);
  const shipping = Math.max(0, Number(order.shippingCost) || 0);
  const totalCost = Math.max(0, Number(order.totalCost) || 0);
  const goodsTotal = Math.max(0, totalCost - shipping);
  const unitPrice = Number((goodsTotal / quantity).toFixed(2));
  const reference = String(
    order.customerReference || order.reference || `SPRAY-${phone}-${Date.now()}`
  ).trim();

  const notesParts = [];
  if (order.notes) notesParts.push(String(order.notes).trim());
  if (order.webpageModel) notesParts.push(`Source: ${order.webpageModel}`);
  if (order.adset && order.adset !== 'Organic') notesParts.push(`Adset: ${order.adset}`);

  const payload = {
    reference,
    shipping,
    discount: 0,
    ...(gov.governorate_id ? { governorate_id: gov.governorate_id } : {}),
    ...(gov.governorate ? { governorate: gov.governorate } : {}),
    customer: {
      name,
      phone,
      phone2: null,
      address
    },
    ...(notesParts.length ? { notes: notesParts.join(' | ') } : {}),
    items: [
      {
        sku: productSku,
        qty: quantity,
        price: unitPrice
      }
    ]
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch(`${baseUrl}/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg =
        data?.error?.message_ar ||
        data?.error?.message ||
        data?.message ||
        `HTTP ${res.status}`;
      console.error(`[Shopzy] POST /orders failed (${res.status}):`, msg, data?.error?.code || '');
      return {
        success: false,
        status: res.status,
        code: data?.error?.code || null,
        reason: msg
      };
    }

    const orderData = data?.data || {};
    console.log(`[Shopzy] Order synced: id=${orderData.id}, ref=${orderData.reference}`);
    return {
      success: true,
      orderId: orderData.id || null,
      reference: orderData.reference || reference,
      duplicate: Boolean(orderData.duplicate),
      data: orderData
    };
  } catch (err) {
    console.error('[Shopzy] POST /orders request error:', err.message);
    return { success: false, reason: err.message };
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  createShopzyOrder,
  resolveGovernorate
};
