const { toEgyptLocal, isValidEgyptPhone } = require('./phone-utils');
const {
  syncOrderToGoogleSheets,
  fetchSheetRows,
  PRODUCT_NAME_AR
} = require('./google-sheets');
const {
  sendOrderToFulfillment,
  getFulfillmentStock,
  getLowStockProducts,
  formatLowStockAlert,
  formatStockReport,
  parseConfirmationArgs,
  getFulfillmentConfirmations,
  formatConfirmationsReport
} = require('./fulfillment');
const {
  callTelegramApi,
  sendTelegramMessage,
  sendDuplicateOrderPrompt
} = require('./telegram');
const { checkDuplicatePhone, invalidateDuplicateCache } = require('./duplicate-checker');
const { savePendingOrder, getPendingOrder, deletePendingOrder } = require('./pending-orders-store');
const { getAbandonedLead, markLeadRecovered } = require('./abandoned-leads-store');
const { readState, writeState, generateSummaryReport, buildProgressBar } = require('./daily-summary');

function computeBundlePrice(qty) {
  const q = parseInt(qty, 10) || 1;
  if (q === 2) return 790;
  if (q >= 3) return 790 + (q - 2) * 395;
  return 450;
}

function parseOrderCommandText(text) {
  const body = text.replace(/^\/(order|طلب|تسجيل)\s*/i, '').trim();
  if (!body) return null;

  if (body.includes('|')) {
    const parts = body.split('|').map((p) => p.trim());
    const [name, phone, city, address, qtyRaw, totalRaw, model] = parts;
    if (!phone || !isValidEgyptPhone(phone)) return null;
    const quantity = parseInt(qtyRaw || '1', 10) || 1;
    const totalCost = parseFloat(totalRaw) || computeBundlePrice(quantity);
    const localPhone = toEgyptLocal(phone);
    return {
      name: name || 'عميل واتساب',
      phone: localPhone,
      city: city || 'غير محدد',
      address: address || 'غير محدد',
      quantity,
      totalCost,
      shippingCost: 0,
      webpageModel: model || 'Whatsapp',
      paymentStatus: 'COD',
      productName: PRODUCT_NAME_AR,
      customerReference: `MANUAL-${localPhone}-${Date.now()}`
    };
  }

  // Multi-line WhatsApp/Messenger parser
  const lines = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let name = '';
  let phone = '';
  let city = '';
  let address = '';
  let quantity = 1;
  let totalCost = 0;

  for (const line of lines) {
    const phoneMatch = line.match(/(01[0125]\d{8})/);
    if (!phone && phoneMatch) phone = phoneMatch[1];

    const cleanVal = line.replace(/^[^:：]+[:：]\s*/, '').trim();
    if (/^(الاسم|اسم|name)/i.test(line)) name = cleanVal;
    else if (/^(المحافظة|محافظة|المدينة|city|gov)/i.test(line)) city = cleanVal;
    else if (/^(العنوان|عنوان|address)/i.test(line)) address = cleanVal;
    else if (/^(الكمية|كمية|qty|quantity)/i.test(line)) quantity = parseInt(cleanVal, 10) || 1;
    else if (/^(السعر|الإجمالي|الاجمالي|total)/i.test(line)) totalCost = parseFloat(cleanVal) || 0;
  }

  if (!phone || !isValidEgyptPhone(phone)) return null;
  const localPhone = toEgyptLocal(phone);
  return {
    name: name || lines[0] || 'عميل واتساب',
    phone: localPhone,
    city: city || 'غير محدد',
    address: address || 'غير محدد',
    quantity,
    totalCost: totalCost || computeBundlePrice(quantity),
    shippingCost: 0,
    webpageModel: 'Whatsapp',
    paymentStatus: 'COD',
    productName: PRODUCT_NAME_AR,
    customerReference: `MANUAL-${localPhone}-${Date.now()}`
  };
}

function parseAbandonedLeadFromMessage(messageText, key) {
  const text = String(messageText || '');
  const qtyMatch = text.match(/الكمية المختارة:\s*(\d+)/);
  const adsetMatch = text.match(/Adset:\s*(.+)/);
  const dataLineMatch = text.match(/البيانات المسجلة:\s*(.+)/);

  let name = '';
  let phone = toEgyptLocal(key || '');
  let city = '';
  let address = '';

  if (dataLineMatch && dataLineMatch[1] !== 'لا يوجد') {
    const parts = dataLineMatch[1].split('|').map((p) => p.trim());
    for (const part of parts) {
      if (part.startsWith('الاسم:')) name = part.replace(/^الاسم:\s*/, '').trim();
      else if (part.startsWith('الموبايل:')) phone = toEgyptLocal(part.replace(/^الموبايل:\s*/, '').trim());
      else if (part.startsWith('المحافظة:')) city = part.replace(/^المحافظة:\s*/, '').trim();
      else if (part.startsWith('العنوان:')) address = part.replace(/^العنوان:\s*/, '').trim();
    }
  }

  return {
    key,
    name,
    phone,
    city,
    address,
    quantity: qtyMatch ? parseInt(qtyMatch[1], 10) || 1 : 1,
    adset: adsetMatch ? adsetMatch[1].trim() : ''
  };
}

async function handleCallbackQuery(callbackQuery) {
  const data = callbackQuery.data || '';
  const chatId = callbackQuery.message?.chat?.id;
  const callbackId = callbackQuery.id;

  if (data.startsWith('dup_confirm:')) {
    const pendingId = data.split(':')[1];
    const order = getPendingOrder(pendingId);
    if (!order) {
      await callTelegramApi('answerCallbackQuery', {
        callback_query_id: callbackId,
        text: 'الطلب ده تم التعامل معاه بالفعل أو انتهت صلاحيته.'
      });
      return { ok: true };
    }
    const [sheetRes, fulfillmentRes] = await Promise.all([
      syncOrderToGoogleSheets(order),
      sendOrderToFulfillment(order).catch((e) => ({ success: false, reason: e.message }))
    ]);
    invalidateDuplicateCache();
    deletePendingOrder(pendingId);
    const ffOk = Boolean(fulfillmentRes?.success);
    const ffLine = ffOk
      ? `\n🚚 <b>سيستم الشحن:</b> <code>#${fulfillmentRes.orderNumber}</code> ✅`
      : `\n⚠️ <b>سيستم الشحن:</b> ${fulfillmentRes?.reason || 'تعذر التسجيل'}`;
    await callTelegramApi('answerCallbackQuery', {
      callback_query_id: callbackId,
      text: ffOk ? '✅ تم تسجيل الطلب في الشيت وسيستم الشحن' : '✅ تم تسجيل الطلب في Google Sheets'
    });
    await sendTelegramMessage(
      `✅ تم تأكيد وتسجيل الطلب المكرر للعميل <b>${order.name}</b> (${order.phone}).${ffLine}`,
      { chatId }
    );
    if (ffOk) {
      try {
        const stockRes = await getFulfillmentStock();
        const low = getLowStockProducts(stockRes);
        if (low.length > 0) await sendTelegramMessage(formatLowStockAlert(low), { chatId });
      } catch {}
    }
    return { ok: true };
  }

  if (data.startsWith('dup_ignore:')) {
    const pendingId = data.split(':')[1];
    deletePendingOrder(pendingId);
    await callTelegramApi('answerCallbackQuery', {
      callback_query_id: callbackId,
      text: '❌ تم تجاهل الطلب المكرر'
    });
    await sendTelegramMessage('❌ تم تجاهل الطلب المكرر ولم يتم تسجيله.', { chatId });
    return { ok: true };
  }

  if (data.startsWith('lead_autocomplete:')) {
    const key = data.split(':')[1];
    const storedLead = getAbandonedLead(key);
    const lead = storedLead || parseAbandonedLeadFromMessage(callbackQuery.message?.text, key);
    const phone = toEgyptLocal(lead?.phone || key || '');

    if (!phone || !isValidEgyptPhone(phone)) {
      await callTelegramApi('answerCallbackQuery', {
        callback_query_id: callbackId,
        text: '⚠️ تعذر قراءة رقم الموبايل الخاص بالطلب.'
      });
      return { ok: true };
    }

    if (storedLead?.registeredToSheet) {
      await callTelegramApi('answerCallbackQuery', {
        callback_query_id: callbackId,
        text: '⚠️ تم تسجيل هذا الطلب بالفعل في الشيت.'
      });
      return { ok: true };
    }

    const dup = await checkDuplicatePhone(phone);
    if (dup.isDuplicate) {
      markLeadRecovered(key, { registeredToSheet: true });
      await callTelegramApi('answerCallbackQuery', {
        callback_query_id: callbackId,
        text: '⚠️ العميل مسجل بالفعل في الشيت!'
      });
      const prevModel = dup.previousOrder?.['Webpage Model'] || 'طلب سابق';
      const prevDate = dup.previousOrder?.Date || '';
      await sendTelegramMessage(
        `⚠️ العميل <b>${lead.name || phone}</b> (<code>${phone}</code>) مسجل بالفعل في Google Sheets (${prevModel}${prevDate ? ` - ${prevDate}` : ''}) — لم يتم تكرار الطلب.`,
        { chatId }
      );
      return { ok: true };
    }

    const quantity = parseInt(lead.quantity || '1', 10) || 1;
    const totalCost = computeBundlePrice(quantity);
    const missingOrder = {
      webpageModel: 'Missing Order',
      paymentStatus: 'not Paid',
      name: lead.name || 'عميل لم يكمل الطلب',
      phone,
      city: lead.city || '',
      address: lead.address || '',
      quantity,
      totalCost,
      shippingCost: 0,
      productName: PRODUCT_NAME_AR,
      adset: lead.adset || '',
      customerReference: `MISSING-${phone}`,
      metadata: 'Abandoned Lead (Autocomplete)'
    };

    const [sheetRes, fulfillmentRes] = await Promise.all([
      syncOrderToGoogleSheets(missingOrder),
      sendOrderToFulfillment(missingOrder).catch((e) => ({ success: false, reason: e.message }))
    ]);

    if (!sheetRes.success) {
      await callTelegramApi('answerCallbackQuery', {
        callback_query_id: callbackId,
        text: '❌ فشل التسجيل في Google Sheets، حاول مرة أخرى.'
      });
      return { ok: true };
    }

    invalidateDuplicateCache();
    markLeadRecovered(key, { registeredToSheet: true });

    const ffOk = Boolean(fulfillmentRes?.success);
    const ffLine = ffOk
      ? `\n🚚 <b>سيستم الشحن:</b> <code>#${fulfillmentRes.orderNumber}</code> ✅`
      : `\n⚠️ <b>سيستم الشحن:</b> ${fulfillmentRes?.reason || 'تعذر التسجيل'}`;

    await callTelegramApi('answerCallbackQuery', {
      callback_query_id: callbackId,
      text: ffOk ? '✅ تم تسجيل الطلب في الشيت وسيستم الشحن' : '✅ تم تسجيل الطلب في Google Sheets'
    });
    await sendTelegramMessage(
      `✅ تم تسجيل الطلب المفقود في Google Sheets${ffOk ? ' وسيستم الشحن' : ''} (Autocomplete):\n👤 <b>${lead.name || 'عميل لم يكمل الطلب'}</b> | 📱 <code>${phone}</code> | 📦 ${quantity} قطعة (${totalCost} ج.م)${ffLine}`,
      { chatId }
    );
    if (ffOk) {
      try {
        const stockRes = await getFulfillmentStock();
        const low = getLowStockProducts(stockRes);
        if (low.length > 0) await sendTelegramMessage(formatLowStockAlert(low), { chatId });
      } catch {}
    }
    return { ok: true };
  }

  if (data.startsWith('lead_recovered:')) {
    const key = data.split(':')[1];
    markLeadRecovered(key);
    await callTelegramApi('answerCallbackQuery', {
      callback_query_id: callbackId,
      text: '✅ تم التعليم كمسترد'
    });
    await sendTelegramMessage(`🎉 تم التعليم على العميل (${key}) كـ <b>تم التواصل / استرداد الطلب</b>.`, { chatId });
    return { ok: true };
  }

  return { ok: true };
}

async function handleTelegramUpdate(update) {
  if (!update || typeof update !== 'object') return { ok: true };

  if (update.callback_query) {
    return handleCallbackQuery(update.callback_query);
  }

  const message = update.message || update.channel_post;
  if (!message || !message.text) return { ok: true };

  const text = message.text.trim();
  const chatId = message.chat.id;

  if (/^\/(stock|مخزون|استوك)/i.test(text)) {
    const stockRes = await getFulfillmentStock();
    await sendTelegramMessage(formatStockReport(stockRes), { chatId });
    return { ok: true };
  }

  if (/^\/(confirmations?|تأكيدات|تاكيدات)/i.test(text)) {
    const argText = text.replace(/^\/(confirmations?|تأكيدات|تاكيدات)\s*/i, '').trim();
    const { from, to, label } = parseConfirmationArgs(argText);
    const confRes = await getFulfillmentConfirmations(from, to);
    await sendTelegramMessage(formatConfirmationsReport(confRes, label), { chatId });
    return { ok: true };
  }

  if (/^\/(summary|تقرير)/i.test(text)) {
    const arg = text.split(/\s+/)[1];
    const customRow = arg ? parseInt(arg, 10) : null;
    const report = await generateSummaryReport({ customStartRow: Number.isNaN(customRow) ? null : customRow });
    await sendTelegramMessage(report.text, { chatId });
    return { ok: true };
  }

  if (/^\/setstart/i.test(text)) {
    const rowNum = parseInt(text.split(/\s+/)[1], 10);
    if (!rowNum || rowNum < 2) {
      await sendTelegramMessage('⚠️ اكتب رقم الصف بعد الأمر، مثال: <code>/setstart 25</code>', { chatId });
      return { ok: true };
    }
    const state = readState();
    state.todayStartRow = rowNum;
    writeState(state);
    await sendTelegramMessage(`✅ تم ضبط صف بداية اليوم على رقم <b>${rowNum}</b>.`, { chatId });
    return { ok: true };
  }

  if (/^\/target/i.test(text)) {
    const targetNum = parseInt(text.split(/\s+/)[1], 10);
    const state = readState();
    if (targetNum && targetNum > 0) {
      state.dailyTarget = targetNum;
      writeState(state);
      await sendTelegramMessage(`🎯 تم تحديث التارجت اليومي إلى <b>${targetNum}</b> طلب.`, { chatId });
    } else {
      await sendTelegramMessage(`🎯 التارجت الحالي: <b>${state.dailyTarget}</b> طلب.\nلتغييره اكتب: <code>/target 30</code>\n${buildProgressBar(0, state.dailyTarget)}`, { chatId });
    }
    return { ok: true };
  }

  if (/^\/(ads|اعلانات)/i.test(text)) {
    const state = readState();
    const res = await fetchSheetRows(state.todayStartRow);
    if (!res.success) {
      await sendTelegramMessage('⚠️ تعذر الاتصال بـ Google Sheets.', { chatId });
      return { ok: true };
    }
    const map = new Map();
    for (const r of res.rows) {
      if (r['Webpage Model'] === 'Missing Order') continue;
      const key = String(r['Extra Data'] || 'Organic').trim() || 'Organic';
      const cur = map.get(key) || { orders: 0, rev: 0 };
      cur.orders += 1;
      cur.rev += parseFloat(r['Order Total Cost']) || 0;
      map.set(key, cur);
    }
    const lines = [`📣 <b>تقرير أداء الإعلانات (من صف ${state.todayStartRow})</b>`];
    if (map.size === 0) lines.push('لا توجد طلبات مسجلة حتى الآن.');
    for (const [k, v] of map.entries()) {
      lines.push(`• <b>${k}</b>: ${v.orders} طلب — ${v.rev} ج.م`);
    }
    await sendTelegramMessage(lines.join('\n'), { chatId });
    return { ok: true };
  }

  if (/^\/(find|بحث)/i.test(text)) {
    const query = text.replace(/^\/(find|بحث)\s*/i, '').trim().toLowerCase();
    if (!query) {
      await sendTelegramMessage('🔍 اكتب الاسم أو رقم الموبايل بعد الأمر، مثال: <code>/find 01012345678</code>', { chatId });
      return { ok: true };
    }
    const res = await fetchSheetRows(2);
    if (!res.success) {
      await sendTelegramMessage('⚠️ تعذر البحث في Google Sheets.', { chatId });
      return { ok: true };
    }
    const matches = res.rows.filter((r) => {
      const name = String(r.Name || '').toLowerCase();
      const phone = String(r['Phone Number'] || '').toLowerCase();
      return name.includes(query) || phone.includes(query);
    }).slice(-5);

    if (matches.length === 0) {
      await sendTelegramMessage(`🔍 مفيش نتائج مطابقة لـ <b>${query}</b>.`, { chatId });
      return { ok: true };
    }
    const lines = [`🔍 <b>نتائج البحث عن (${query}):</b>`];
    for (const m of matches) {
      lines.push(`• ${m.Name} | <code>${m['Phone Number']}</code> | ${m.City} | ${m['Order Total Cost']} ج.م | ${m['Payment Status']} (${m.Date})`);
    }
    await sendTelegramMessage(lines.join('\n'), { chatId });
    return { ok: true };
  }

  if (/^\/(order|طلب|تسجيل)/i.test(text)) {
    const order = parseOrderCommandText(text);
    if (!order) {
      await sendTelegramMessage(
        '⚠️ الصيغة غير مكتملة. استخدم:\n<code>/order الاسم | 01012345678 | القاهرة | العنوان | 1 | 450 | Whatsapp</code>',
        { chatId }
      );
      return { ok: true };
    }

    const dup = await checkDuplicatePhone(order.phone);
    if (dup.isDuplicate) {
      const pendingId = savePendingOrder(order);
      await sendDuplicateOrderPrompt(pendingId, order, dup.previousOrder);
      return { ok: true };
    }

    await syncOrderToGoogleSheets(order);
    invalidateDuplicateCache();
    await sendTelegramMessage(
      `✅ تم تسجيل الطلب بنجاح للعميل <b>${order.name}</b> (${order.phone}) — ${order.totalCost} ج.م.`,
      { chatId }
    );
    return { ok: true };
  }

  return { ok: true };
}

module.exports = { handleTelegramUpdate };
