const fs = require('fs');
const path = require('path');
const { toEgyptLocal } = require('./phone-utils');

const STORE_PATH = path.join(process.cwd(), 'abandoned-leads.json');
const memoryLeads = new Map();

function readLeads() {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
      return parsed && typeof parsed === 'object' ? parsed : {};
    }
  } catch {
    // Ignore on read-only FS
  }
  return Object.fromEntries(memoryLeads.entries());
}

function writeLeads(obj) {
  for (const [k, v] of Object.entries(obj)) {
    memoryLeads.set(k, v);
  }
  try {
    fs.writeFileSync(STORE_PATH, JSON.stringify(obj, null, 2));
  } catch {
    // Ignore on read-only FS
  }
}

function upsertAbandonedLead(lead) {
  const key = toEgyptLocal(lead.phone) || lead.sessionId || `lead_${Date.now()}`;
  const store = readLeads();
  const existing = store[key] || memoryLeads.get(key) || {};
  const record = {
    ...existing,
    ...lead,
    key,
    updatedAt: new Date().toISOString(),
    recovered: Boolean(existing.recovered)
  };
  store[key] = record;
  writeLeads(store);
  return record;
}

function markLeadRecovered(key, extra = {}) {
  const store = readLeads();
  const record = store[key] || memoryLeads.get(key);
  if (record) {
    Object.assign(record, extra, {
      recovered: true,
      recoveredAt: new Date().toISOString()
    });
    store[key] = record;
    writeLeads(store);
    return record;
  }
  return null;
}

function getAbandonedLead(key) {
  const store = readLeads();
  return store[key] || memoryLeads.get(key) || null;
}

module.exports = {
  upsertAbandonedLead,
  markLeadRecovered,
  getAbandonedLead
};
