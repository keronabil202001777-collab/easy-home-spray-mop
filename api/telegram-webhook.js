const { handleTelegramUpdate } = require('../lib/telegram-bot-listener');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).json({ ok: true, message: 'Easy Home Telegram Webhook is active.' });
  }

  try {
    const update = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    await handleTelegramUpdate(update);
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('[TelegramWebhook] Error:', err.message);
    return res.status(200).json({ ok: false, error: err.message });
  }
};
