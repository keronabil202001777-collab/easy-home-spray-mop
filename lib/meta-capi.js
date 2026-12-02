const crypto = require('crypto');
const { toEgyptIntl } = require('./phone-utils');
const { PRODUCT_NAME_AR } = require('./google-sheets');

function sha256(val) {
  return crypto.createHash('sha256').update(String(val)).digest('hex');
}

function hashPhone(phone) {
  const intl = toEgyptIntl(phone);
  return intl ? sha256(intl) : '';
}

function hashMetaField(val) {
  const clean = String(val || '').trim().toLowerCase();
  return clean ? sha256(clean) : '';
}

/**
 * Send server-side Meta Conversions API Purchase event for all configured Pixel IDs.
 */
async function sendMetaCapiPurchase({
  eventId,
  orderTotal,
  quantity,
  name,
  phone,
  city,
  clientIp,
  userAgent,
  fbc,
  fbp,
  sourceUrl
}) {
  const accessToken = process.env.FB_ACCESS_TOKEN || process.env.META_ACCESS_TOKEN;
  const rawPixels = process.env.FB_PIXEL_IDS || '';
  const pixelIds = rawPixels.split(',').map((s) => s.trim()).filter(Boolean);

  if (!accessToken || pixelIds.length === 0) {
    console.warn('[MetaCAPI] FB_ACCESS_TOKEN or FB_PIXEL_IDS not set; skipping CAPI event.');
    return { success: false, reason: 'FB_ACCESS_TOKEN or FB_PIXEL_IDS missing' };
  }

  const firstName = String(name || '').trim().split(/\s+/)[0] || '';
  const userData = {};
  const hashedPh = hashPhone(phone);
  const hashedFn = hashMetaField(firstName);
  const hashedCt = hashMetaField(city);

  if (hashedPh) userData.ph = [hashedPh];
  if (hashedFn) userData.fn = [hashedFn];
  if (hashedCt) userData.ct = [hashedCt];
  if (clientIp) userData.client_ip_address = clientIp;
  if (userAgent) userData.client_user_agent = userAgent;
  if (fbc) userData.fbc = fbc;
  if (fbp) userData.fbp = fbp;

  const eventPayload = {
    data: [
      {
        event_name: 'Purchase',
        event_time: Math.floor(Date.now() / 1000),
        event_id: eventId || `order_${Date.now()}`,
        action_source: 'website',
        event_source_url: sourceUrl || undefined,
        user_data: userData,
        custom_data: {
          currency: 'EGP',
          value: Number(orderTotal) || 0,
          content_name: PRODUCT_NAME_AR,
          content_type: 'product',
          num_items: Number(quantity) || 1
        }
      }
    ]
  };

  const results = await Promise.all(
    pixelIds.map(async (pixelId) => {
      const url = `https://graph.facebook.com/v19.0/${pixelId}/events?access_token=${encodeURIComponent(accessToken)}`;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(eventPayload)
        });
        const data = await res.json();
        return { pixelId, ok: res.ok, data };
      } catch (err) {
        return { pixelId, ok: false, error: err.message };
      }
    })
  );

  return { success: results.some((r) => r.ok), results };
}

module.exports = {
  hashPhone,
  hashMetaField,
  sendMetaCapiPurchase
};
