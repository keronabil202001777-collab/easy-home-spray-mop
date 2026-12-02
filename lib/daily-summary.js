const fs = require('fs');
const path = require('path');
const { fetchSheetRows, parseNumericCost, formatCairoDateTime12h } = require('./google-sheets');
const { sendTelegramMessage } = require('./telegram');

const STATE_PATH = path.join(process.cwd(), 'daily-summary-state.json');

function getCairoDateKey() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

function readState() {
  const defaultStart = parseInt(process.env.DEFAULT_START_ROW || '2', 10);
  const fallback = {
    dateKey: getCairoDateKey(),
    todayStartRow: defaultStart,
    lastProcessedRow: defaultStart - 1,
    dailyTarget: 20
  };
  try {
    if (fs.existsSync(STATE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
      return { ...fallback, ...parsed };
    }
  } catch {
    // Ignore read error
  }
  return fallback;
}

function writeState(state) {
  try {
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
  } catch {
    // Ignore on read-only serverless FS
  }
}

function buildProgressBar(current, target) {
  const safeTarget = Math.max(1, target || 1);
  const pct = Math.min(100, Math.round((current / safeTarget) * 100));
  const filled = Math.round(pct / 10);
  const bar = '🟩'.repeat(filled) + '⬜'.repeat(10 - filled);
  return `${bar} ${pct}% (${current}/${safeTarget})`;
}

async function generateSummaryReport({ customStartRow = null, milestone = '' } = {}) {
  const state = readState();
  const today = getCairoDateKey();
  if (state.dateKey !== today) {
    state.dateKey = today;
    state.todayStartRow = Math.max(
      parseInt(process.env.DEFAULT_START_ROW || '2', 10),
      (state.lastProcessedRow || 1) + 1
    );
    writeState(state);
  }

  const startRow = customStartRow || state.todayStartRow;
  const sheetRes = await fetchSheetRows(startRow);
  if (!sheetRes.success) {
    return {
      success: false,
      text: `⚠️ تعذر قراءة Google Sheets: ${sheetRes.reason || 'خطأ غير معروف'}`
    };
  }

  const rows = sheetRes.rows || [];
  let confirmedOrders = 0;
  let totalRevenue = 0;
  let totalQty = 0;
  let missingCount = 0;
  const adsetMap = new Map();

  for (const row of rows) {
    const model = String(row['Webpage Model'] || '').trim();
    const status = String(row['Payment Status'] || '').trim().toUpperCase();
    if (model === 'Missing Order' || status === 'MISSING') {
      missingCount += 1;
      continue;
    }
    const cost = parseNumericCost(row['Order Total Cost'], 0);
    const qty = parseInt(row['Product Quantity'] || 1, 10) || 1;
    const adset = String(row['Extra Data'] || 'Organic').trim() || 'Organic';

    confirmedOrders += 1;
    totalRevenue += cost;
    totalQty += qty;

    const prev = adsetMap.get(adset) || { orders: 0, revenue: 0 };
    prev.orders += 1;
    prev.revenue += cost;
    adsetMap.set(adset, prev);
  }

  if (rows.length > 0 && !customStartRow) {
    const lastRowNum = rows[rows.length - 1].rowNumber || startRow + rows.length - 1;
    state.lastProcessedRow = Math.max(state.lastProcessedRow, lastRowNum);
    writeState(state);
  }

  const headerTitle = milestone
    ? `📊 <b>تقرير Easy Home (${milestone})</b>`
    : `📊 <b>ملخص مبيعات Easy Home</b>`;

  const lines = [
    headerTitle,
    `🕒 <b>الوقت:</b> ${formatCairoDateTime12h()}`,
    `📄 <b>من صف:</b> ${startRow} (عدد الصفوف: ${rows.length})`,
    `━━━━━━━━━━━━━━`,
    `✅ <b>الطلبات المؤكدة:</b> ${confirmedOrders}`,
    `📦 <b>إجمالي القطع:</b> ${totalQty}`,
    `💰 <b>إجمالي المبيعات:</b> ${totalRevenue.toLocaleString('en-US')} ج.م`,
    `⚠️ <b>سلات متروكة:</b> ${missingCount}`,
    `🎯 <b>التارجت اليومي:</b>\n${buildProgressBar(confirmedOrders, state.dailyTarget)}`
  ];

  if (adsetMap.size > 0) {
    lines.push(`━━━━━━━━━━━━━━`, `📣 <b>أداء الحملات:</b>`);
    for (const [name, stats] of adsetMap.entries()) {
      lines.push(`• ${name}: ${stats.orders} طلب (${stats.revenue} ج.م)`);
    }
  }

  return { success: true, text: lines.join('\n'), state };
}

async function runDailyMilestoneCron(milestone = 'تحديث') {
  const report = await generateSummaryReport({ milestone });
  await sendTelegramMessage(report.text);
  return report;
}

module.exports = {
  readState,
  writeState,
  buildProgressBar,
  generateSummaryReport,
  runDailyMilestoneCron
};
