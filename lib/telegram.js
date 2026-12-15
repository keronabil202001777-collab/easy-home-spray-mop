const { toEgyptIntl, toEgyptLocal } = require('./phone-utils');
const { formatCairoDateTime12h, PRODUCT_NAME_AR } = require('./google-sheets');
const { resolveAdsetName } = require('./adset-helper');

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getTelegramConfig() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    return null;
  }
  return { token, chatId };
}

async function callTelegramApi(method, body) {
  const cfg = getTelegramConfig();
  if (!cfg) {
    console.warn(`[Telegram] Credentials missing; skipped ${method}.`);
    return { success: false, reason: 'Credentials missing' };
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${cfg.token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    return { success: Boolean(data.ok), data };
  } catch (err) {
    console.error(`[Telegram] ${method} failed:`, err.message);
    return { success: false, reason: err.message };
  }
}

async function sendTelegramMessage(text, options = {}) {
  const cfg = getTelegramConfig();
  if (!cfg) {
    console.warn('[Telegram] Credentials missing; cannot send message.');
    return { success: false, reason: 'Credentials missing' };
  }

  return callTelegramApi('sendMessage', {
    chat_id: options.chatId || cfg.chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...options
  });
}

function buildWhatsAppUrl(phone, name, qty, totalCost) {
  const intl = toEgyptIntl(phone);
  if (!intl) return '';
  const msg = `أهلاً بك يا ${name || 'فندم'} 👋\nبنتواصل مع حضرتك من *Easy Home (ايزي هوم)* لتأكيد طلبك:\n✨ ${PRODUCT_NAME_AR}\n📦 الكمية: ${qty} قطعة\n💰 الإجمالي: ${totalCost} ج.م (شحن مجاني)\nممكن تأكيد العنوان عشان نجهز الشحنة فوراً؟ 🚚`;
  return `https://wa.me/${intl}?text=${encodeURIComponent(msg)}`;
}

async function sendTelegramNotification({
  status = 'طلب جديد',
  paymentMethod = 'الدفع عند الاستلام (COD)',
  quantity = 1,
  totalCost = 450,
  name = '',
  phone = '',
  city = '',
  address = '',
  adset = '',
  fulfillmentOrderNumber = '',
  fulfillmentError = ''
}) {
  const localPhone = toEgyptLocal(phone);
  const waUrl = buildWhatsAppUrl(localPhone, name, quantity, totalCost);
  const adsetLabel = resolveAdsetName(adset);

  const fulfillmentLine = fulfillmentOrderNumber
    ? `🚚 <b>سيستم الشحن:</b> <code>#${escapeHtml(fulfillmentOrderNumber)}</code> ✅`
    : (fulfillmentError ? `⚠️ <b>سيستم الشحن:</b> ${escapeHtml(fulfillmentError)}` : null);

  const lines = [
    `🔥 <b>${escapeHtml(status)} - Easy Home</b>`,
    `🕒 <b>الوقت:</b> ${escapeHtml(formatCairoDateTime12h())}`,
    `🧼 <b>المنتج:</b> ${escapeHtml(PRODUCT_NAME_AR)}`,
    `📦 <b>الكمية:</b> ${escapeHtml(quantity)} قطعة`,
    `💰 <b>الإجمالي:</b> ${escapeHtml(totalCost)} ج.م (شحن مجاني)`,
    `💳 <b>الدفع:</b> ${escapeHtml(paymentMethod)}`,
    fulfillmentLine,
    `━━━━━━━━━━━━━━`,
    `👤 <b>الاسم:</b> ${escapeHtml(name)}`,
    `📱 <b>الموبايل:</b> <code>${escapeHtml(localPhone)}</code>`,
    `📍 <b>المحافظة:</b> ${escapeHtml(city)}`,
    address ? `🏠 <b>العنوان:</b> ${escapeHtml(address)}` : null,
    `📣 <b>الحملة/Adset:</b> ${escapeHtml(adsetLabel)}`
  ].filter(Boolean);

  const replyMarkup = waUrl
    ? { inline_keyboard: [[{ text: '💬 مراسلة العميل واتساب فوراً', url: waUrl }]] }
    : undefined;

  return sendTelegramMessage(lines.join('\n'), { reply_markup: replyMarkup });
}

async function sendAbandonedCartAlert({ key, name, phone, city, address, quantity, adset }) {
  const localPhone = toEgyptLocal(phone);
  const intlPhone = toEgyptIntl(phone);
  const filled = [];
  const missing = [];

  if (name) filled.push(`الاسم: ${name}`); else missing.push('الاسم');
  if (localPhone) filled.push(`الموبايل: ${localPhone}`); else missing.push('الموبايل');
  if (city) filled.push(`المحافظة: ${city}`); else missing.push('المحافظة');
  if (address) filled.push(`العنوان: ${address}`); else missing.push('العنوان');

  const lines = [
    `⚠️ <b>عميل ساب الفورم قبل التأكيد (سلة متروكة)</b>`,
    `🕒 <b>الوقت:</b> ${escapeHtml(formatCairoDateTime12h())}`,
    `🧼 <b>المنتج:</b> ${escapeHtml(PRODUCT_NAME_AR)}`,
    `📦 <b>الكمية المختارة:</b> ${escapeHtml(quantity || 1)}`,
    `✅ <b>البيانات المسجلة:</b> ${escapeHtml(filled.join(' | ') || 'لا يوجد')}`,
    `❌ <b>الناقص:</b> ${escapeHtml(missing.join('، ') || 'لا يوجد')}`,
    `📣 <b>Adset:</b> ${escapeHtml(resolveAdsetName(adset))}`
  ];

  const buttons = [];
  if (intlPhone) {
    const waMsg = `أهلاً بك يا ${name || 'فندم'} 👋\nشفنا إنك كنت بتطلب *الموب الرشّاشة* من Easy Home ومكملتش الطلب.\nالعرض لسه متاح النهاردة بشحن مجاني! تحب نأكدلك الأوردر؟`;
    buttons.push([{ text: '💬 متابعة العميل واتساب', url: `https://wa.me/${intlPhone}?text=${encodeURIComponent(waMsg)}` }]);
  }
  buttons.push([{ text: '⚡ تسجيل الطلب في الشيت (Autocomplete)', callback_data: `lead_autocomplete:${key}` }]);
  buttons.push([{ text: '✅ تم التواصل / استرداد الطلب', callback_data: `lead_recovered:${key}` }]);

  return sendTelegramMessage(lines.join('\n'), {
    reply_markup: { inline_keyboard: buttons }
  });
}

async function sendDuplicateOrderPrompt(pendingId, order, previousOrder) {
  const localPhone = toEgyptLocal(order.phone);
  const prevDate = previousOrder?.Date || 'غير معروف';
  const prevName = previousOrder?.Name || '';

  const lines = [
    `🚨 <b>تنبيه: طلب مكرر لنفس الرقم!</b>`,
    `📱 <b>الرقم:</b> <code>${escapeHtml(localPhone)}</code>`,
    `👤 <b>الطلب الجديد:</b> ${escapeHtml(order.name)} | ${escapeHtml(order.quantity)} قطعة | ${escapeHtml(order.totalCost)} ج.م`,
    `📍 <b>المحافظة:</b> ${escapeHtml(order.city)} - ${escapeHtml(order.address)}`,
    `━━━━━━━━━━━━━━`,
    `🕒 <b>آخر طلب مسجل:</b> ${escapeHtml(prevName)} (${escapeHtml(prevDate)})`,
    `تحب تسجل الطلب الجديد في الشيت ولا تتجاهله؟`
  ];

  return sendTelegramMessage(lines.join('\n'), {
    reply_markup: {
      inline_keyboard: [
        [
          { text: '✅ تأكيد وتسجيل الطلب', callback_data: `dup_confirm:${pendingId}` },
          { text: '❌ تجاهل (مكرر)', callback_data: `dup_ignore:${pendingId}` }
        ]
      ]
    }
  });
}

module.exports = {
  callTelegramApi,
  sendTelegramMessage,
  sendTelegramNotification,
  sendAbandonedCartAlert,
  sendDuplicateOrderPrompt
};
