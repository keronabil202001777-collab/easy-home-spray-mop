const { runDailyMilestoneCron } = require('../lib/daily-summary');
const { getFulfillmentStock, getLowStockProducts, formatLowStockAlert } = require('../lib/fulfillment');
const { sendTelegramMessage } = require('../lib/telegram');

module.exports = async function handler(req, res) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && req.headers.authorization !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }

  const url = new URL(req.url, 'http://localhost');
  const milestone = url.searchParams.get('milestone') || 'تقرير دوري';

  try {
    const result = await runDailyMilestoneCron(milestone);

    // Also check low stock (<= 10 pieces) during scheduled milestones
    let lowStockAlertSent = false;
    try {
      const stockRes = await getFulfillmentStock();
      const lowProducts = getLowStockProducts(stockRes);
      if (lowProducts.length > 0) {
        await sendTelegramMessage(formatLowStockAlert(lowProducts));
        lowStockAlertSent = true;
      }
    } catch (stockErr) {
      console.warn('[CronDailySummary] Low stock check failed:', stockErr.message);
    }

    return res.status(200).json({ ok: true, milestone, success: result.success, lowStockAlertSent });
  } catch (err) {
    console.error('[CronDailySummary] Error:', err.message);
    return res.status(500).json({ ok: false, error: err.message });
  }
};
