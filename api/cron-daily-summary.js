const { runDailyMilestoneCron } = require('../lib/daily-summary');

module.exports = async function handler(req, res) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && req.headers.authorization !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }

  const url = new URL(req.url, 'http://localhost');
  const milestone = url.searchParams.get('milestone') || 'تقرير دوري';

  try {
    const result = await runDailyMilestoneCron(milestone);
    return res.status(200).json({ ok: true, milestone, success: result.success });
  } catch (err) {
    console.error('[CronDailySummary] Error:', err.message);
    return res.status(500).json({ ok: false, error: err.message });
  }
};
