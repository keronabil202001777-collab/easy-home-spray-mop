const fs = require('fs');
const path = require('path');

const STORE_PATH = path.join(process.cwd(), 'pending-orders.json');
const memoryMap = new Map();

function readStore() {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
      return parsed && typeof parsed === 'object' ? parsed : {};
    }
  } catch {
    // Ignore read errors on serverless read-only FS
  }
  return Object.fromEntries(memoryMap.entries());
}

function writeStore(obj) {
  for (const [k, v] of Object.entries(obj)) {
    memoryMap.set(k, v);
  }
  try {
    fs.writeFileSync(STORE_PATH, JSON.stringify(obj, null, 2));
  } catch {
    // Fallback to in-memory map on read-only serverless FS
  }
}

function savePendingOrder(order) {
  const id = `dup_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const store = readStore();
  store[id] = { ...order, id, createdAt: new Date().toISOString() };
  writeStore(store);
  return id;
}

function getPendingOrder(id) {
  const store = readStore();
  return store[id] || memoryMap.get(id) || null;
}

function deletePendingOrder(id) {
  memoryMap.delete(id);
  const store = readStore();
  if (store[id]) {
    delete store[id];
    writeStore(store);
  }
}

module.exports = {
  savePendingOrder,
  getPendingOrder,
  deletePendingOrder
};
