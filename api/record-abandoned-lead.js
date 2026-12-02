const { toEgyptLocal, isValidEgyptPhone } = require('../lib/phone-utils');
const { upsertAbandonedLead } = require('../lib/abandoned-leads-store');
const { sendAbandonedCartAlert } = require('../lib/telegram');
const { syncOrderToGoogleSheets, PRODUCT_NAME_AR } = require('../lib/google-sheets');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const phone = toEgyptLocal(body.phone || '');
    if (!isValidEgyptPhone(phone)) {
      return res.status(200).json({ ok: false, ignored: true, reason: 'Phone incomplete' });
    }

    const record = upsertAbandonedLead({
      name: String(body.name || '').trim(),
      phone,
      city: String(body.city || '').trim(),
      address: String(body.address || '').trim(),
      quantity: parseInt(body.quantity || '1', 10) || 1,
      adset: String(body.adset || '').trim(),
      sessionId: String(body.sessionId || '').trim()
    });

    // Only alert once per lead key unless updated significantly
    if (!record.alertSent) {
      record.alertSent = true;
      upsertAbandonedLead(record);

      await Promise.allSettled([
        sendAbandonedCartAlert(record),
        syncOrderToGoogleSheets({
          webpageModel: 'Missing Order',
          paymentStatus: 'not Paid',
          name: record.name || 'عميل لم يكمل الطلب',
          phone: record.phone,
          city: record.city,
          address: record.address,
          quantity: record.quantity,
          totalCost: record.quantity === 2 ? 699 : 399,
          shippingCost: 0,
          productName: PRODUCT_NAME_AR,
          adset: record.adset,
          customerReference: `MISSING-${record.phone}`,
          metadata: 'Abandoned Lead'
        })
      ]);
    }

    return res.status(200).json({ ok: true, key: record.key });
  } catch (err) {
    console.error('[AbandonedLead] Error:', err.message);
    return res.status(500).json({ ok: false, error: err.message });
  }
};
