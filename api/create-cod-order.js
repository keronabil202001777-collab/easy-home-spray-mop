const { toEgyptLocal, isValidEgyptPhone } = require('../lib/phone-utils');
const { syncOrderToGoogleSheets, PRODUCT_NAME_AR } = require('../lib/google-sheets');
const {
  sendOrderToFulfillment,
  getFulfillmentStock,
  getLowStockProducts,
  formatLowStockAlert
} = require('../lib/fulfillment');
const { sendTelegramNotification, sendTelegramMessage, sendDuplicateOrderPrompt } = require('../lib/telegram');
const { sendMetaCapiPurchase } = require('../lib/meta-capi');
const { checkDuplicatePhone, invalidateDuplicateCache } = require('../lib/duplicate-checker');
const { savePendingOrder } = require('../lib/pending-orders-store');
const { markLeadRecovered } = require('../lib/abandoned-leads-store');

function calculateTotal(quantity) {
  const qty = parseInt(quantity, 10) || 1;
  if (qty === 2) return 790;
  if (qty >= 3) return 790 + (qty - 2) * 395;
  return 450;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const name = String(body.name || '').trim();
    const phone = toEgyptLocal(body.phone || '');
    const city = String(body.city || '').trim();
    const address = String(body.address || '').trim();
    const quantity = parseInt(body.quantity || '1', 10) || 1;
    const totalCost = calculateTotal(quantity);
    const adset = String(body.adset || body.utm_content || body.utm_campaign || 'Organic').trim();
    const eventId = String(body.eventId || `order_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);

    if (!name || !isValidEgyptPhone(phone) || !city || !address) {
      return res.status(400).json({
        ok: false,
        error: 'برجاء التأكد من إدخال الاسم ورقم الموبايل المصري الصحيح والمحافظة والعنوان.'
      });
    }

    const order = {
      webpageModel: 'AI Funnel',
      paymentStatus: 'COD',
      name,
      phone,
      city,
      address,
      quantity,
      totalCost,
      shippingCost: 0,
      productName: PRODUCT_NAME_AR,
      adset,
      metadata: JSON.stringify({
        utm_source: body.utm_source || '',
        utm_campaign: body.utm_campaign || '',
        utm_content: body.utm_content || '',
        campaign_id: body.campaign_id || '',
        adset_name: body.adset_name || '',
        adset_id: body.adset_id || '',
        ad_name: body.ad_name || '',
        ad_id: body.ad_id || ''
      }),
      customerReference: eventId
    };

    const dup = await checkDuplicatePhone(phone);
    if (dup.isDuplicate) {
      const pendingId = savePendingOrder(order);
      await sendDuplicateOrderPrompt(pendingId, order, dup.previousOrder);
      return res.status(200).json({
        ok: true,
        duplicateDetected: true,
        orderId: eventId,
        totalCost
      });
    }

    const clientIp =
      (req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
      req.socket?.remoteAddress ||
      '';
    const userAgent = req.headers['user-agent'] || '';

    const [sheetsRes, fulfillmentRes, capiRes] = await Promise.allSettled([
      syncOrderToGoogleSheets(order),
      sendOrderToFulfillment(order),
      sendMetaCapiPurchase({
        eventId,
        orderTotal: totalCost,
        quantity,
        name,
        phone,
        city,
        clientIp,
        userAgent,
        fbc: body.fbc || '',
        fbp: body.fbp || '',
        sourceUrl: body.sourceUrl || ''
      })
    ]);

    const fulfillmentVal = fulfillmentRes.status === 'fulfilled'
      ? fulfillmentRes.value
      : { success: false, reason: fulfillmentRes.reason?.message || 'Fulfillment error' };

    const tgRes = await sendTelegramNotification({
      status: 'طلب جديد (دفع عند الاستلام)',
      paymentMethod: 'الدفع عند الاستلام (COD)',
      quantity,
      totalCost,
      name,
      phone,
      city,
      address,
      adset,
      fulfillmentOrderNumber: fulfillmentVal.success ? fulfillmentVal.orderNumber : '',
      fulfillmentError: !fulfillmentVal.success ? fulfillmentVal.reason : ''
    }).catch((err) => ({ success: false, reason: err.message }));

    // Check low stock (<= 10 pieces) after successful fulfillment order
    if (fulfillmentVal.success) {
      try {
        const stockRes = await getFulfillmentStock();
        const lowProducts = getLowStockProducts(stockRes);
        if (lowProducts.length > 0) {
          await sendTelegramMessage(formatLowStockAlert(lowProducts));
        }
      } catch (stockErr) {
        console.warn('[CreateCodOrder] Low stock check failed:', stockErr.message);
      }
    }

    invalidateDuplicateCache();
    markLeadRecovered(phone, { registeredToSheet: true });

    return res.status(200).json({
      ok: true,
      orderId: eventId,
      totalCost,
      fulfillmentOrderNumber: fulfillmentVal.success ? fulfillmentVal.orderNumber : null,
      integrations: {
        sheets: sheetsRes.status === 'fulfilled' ? sheetsRes.value.success : false,
        fulfillment: Boolean(fulfillmentVal.success),
        telegram: Boolean(tgRes?.success),
        capi: capiRes.status === 'fulfilled' ? capiRes.value.success : false
      }
    });
  } catch (err) {
    console.error('[CreateCodOrder] Error:', err.message);
    return res.status(500).json({
      ok: false,
      error: 'حصلت مشكلة بسيطة أثناء تسجيل الطلب، جرب تاني لو سمحت.'
    });
  }
};
