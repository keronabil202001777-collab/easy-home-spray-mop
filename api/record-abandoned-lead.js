const { toEgyptLocal, isValidEgyptPhone } = require('../lib/phone-utils');
const { upsertAbandonedLead } = require('../lib/abandoned-leads-store');
const { sendAbandonedCartAlert } = require('../lib/telegram');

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

    // Ignore if this customer already completed their order
    if (record.recovered) {
      return res.status(200).json({ ok: true, ignored: true, reason: 'Already ordered' });
    }

    // Only alert once per lead key; do NOT write to Google Sheets until Autocomplete is pressed
    if (!record.alertSent) {
      record.alertSent = true;
      upsertAbandonedLead(record);

      await sendAbandonedCartAlert(record);
    }

    return res.status(200).json({ ok: true, key: record.key });
  } catch (err) {
    console.error('[AbandonedLead] Error:', err.message);
    return res.status(500).json({ ok: false, error: err.message });
  }
};
