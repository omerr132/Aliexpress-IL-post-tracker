importScripts("core.js");

const ORDERS_URL = "https://www.aliexpress.com/p/order/index.html";
const MESSAGES_URL = "https://messages.google.com/web/conversations";
const DASHBOARD_URL = chrome.runtime.getURL("dashboard.html");

const DEFAULT_SETTINGS = {
  carrierSenders: ["Israel_Post", "052-999-7777"],
  messageHistoryLoads: 1,
  orderHistoryMonths: 2
};

chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: DASHBOARD_URL }));

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "START_SYNC") {
    startSync();
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === "OPEN_URL" && /^https:\/\//i.test(message.url || "")) {
    chrome.tabs.create({ url: message.url });
    sendResponse({ ok: true });
    return false;
  }

  return false;
});

async function setSyncState(patch) {
  const current = (await chrome.storage.local.get("syncState")).syncState || {};
  await chrome.storage.local.set({ syncState: { ...current, ...patch } });
}

async function findOrCreateTab(urlPrefix, createUrl) {
  const tabs = await chrome.tabs.query({});
  const existing = tabs.find((tab) => String(tab.url || "").startsWith(urlPrefix));
  if (existing?.id) return existing;
  return chrome.tabs.create({ url: createUrl, active: false });
}

async function waitForTab(tabId, timeoutMs = 30000) {
  const existing = await chrome.tabs.get(tabId);
  if (existing.status === "complete") return existing;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error("העמוד לא סיים להיטען בזמן."));
    }, timeoutMs);
    const listener = (updatedId, info, tab) => {
      if (updatedId !== tabId || info.status !== "complete") return;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve(tab);
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function sendWithRetry(tabId, payload, attempts = 12) {
  let lastError;
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await chrome.tabs.sendMessage(tabId, payload);
      if (response) return response;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw lastError || new Error("לא ניתן לקרוא את העמוד.");
}

function mergeOrders(existingOrders, freshOrders) {
  const map = new Map((existingOrders || []).map((order) => [order.orderId, order]));
  return (freshOrders || []).map((fresh) => {
    const old = map.get(fresh.orderId) || {};
    return {
      ...old,
      ...fresh,
      products: fresh.products?.length ? fresh.products : (old.products || []),
      trackingNumbers: old.trackingNumbers || [],
      carrier: old.carrier || "",
      trackingStatus: old.trackingStatus || "unknown"
    };
  });
}

function monthsAgoIso(months) {
  const now = new Date();
  const day = now.getDate();
  now.setHours(0, 0, 0, 0);
  now.setDate(1);
  now.setMonth(now.getMonth() - Math.max(0, Number(months) || 0));
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  now.setDate(Math.min(day, lastDay));
  return now.toISOString();
}

async function readTracking(order) {
  if (!order.trackingUrl) return order;
  const tab = await chrome.tabs.create({ url: order.trackingUrl, active: false });
  try {
    await waitForTab(tab.id);
    const response = await sendWithRetry(tab.id, { type: "EXTRACT_TRACKING" });
    if (!response?.ok) throw new Error(response?.error || "פרטי המעקב לא נקראו.");
    return {
      ...order,
      ...response.tracking,
      trackingNumbers: response.tracking.trackingNumbers || [],
      trackingCheckedAt: new Date().toISOString()
    };
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => undefined);
  }
}

async function startSync() {
  const state = (await chrome.storage.local.get(["db", "settings", "syncState"]));
  if (state.syncState?.running) return;

  const startedAt = new Date().toISOString();
  await setSyncState({ running: true, stage: "פותח את AliExpress", error: "", startedAt });

  try {
    const settings = { ...DEFAULT_SETTINGS, ...(state.settings || {}) };
    const db = state.db || { orders: [], shipments: [] };
    const cutoffAt = monthsAgoIso(settings.orderHistoryMonths);

    const ordersTab = await findOrCreateTab("https://www.aliexpress.com/p/order/index.html", ORDERS_URL);
    await chrome.tabs.reload(ordersTab.id);
    await waitForTab(ordersTab.id);
    await setSyncState({ running: true, stage: "טוען הזמנות מהחודשיים האחרונים" });
    const ordersResponse = await sendWithRetry(ordersTab.id, {
      type: "EXTRACT_ORDERS",
      config: { cutoffAt }
    });
    if (!ordersResponse?.ok) {
      throw new Error(ordersResponse?.error || "לא ניתן לקרוא את רשימת ההזמנות ב-AliExpress.");
    }

    let orders = mergeOrders(db.orders, ordersResponse.orders);
    const unresolved = orders.filter((order) => !order.trackingNumbers?.length && order.trackingUrl);
    for (let i = 0; i < unresolved.length; i += 1) {
      await setSyncState({
        running: true,
        stage: `קורא מספרי מעקב (${i + 1}/${unresolved.length})`
      });
      const updated = await readTracking(unresolved[i]);
      orders = orders.map((order) => order.orderId === updated.orderId ? updated : order);
    }

    await setSyncState({ running: true, stage: "קורא הודעות משלוחים" });
    const messagesTab = await findOrCreateTab("https://messages.google.com/web/", MESSAGES_URL);
    await chrome.tabs.reload(messagesTab.id);
    await waitForTab(messagesTab.id);
    const messagesResponse = await sendWithRetry(messagesTab.id, {
      type: "EXTRACT_MESSAGES",
      config: {
        senders: settings.carrierSenders,
        maxLoads: settings.messageHistoryLoads
      }
    });
    if (!messagesResponse?.ok) throw new Error(messagesResponse?.error || "לא ניתן לקרוא את הודעות המשלוחים.");

    const parsedShipments = messagesResponse.labels
      .map((label) => ParcelCore.parseShipmentLabel(label))
      .filter(Boolean);
    const shipments = ParcelCore.mergeShipments(db.shipments, parsedShipments);

    await chrome.storage.local.set({
      db: {
        orders,
        shipments,
        lastSyncAt: new Date().toISOString(),
        scannedSenders: messagesResponse.scannedSenders || []
      },
      settings
    });
    await setSyncState({ running: false, stage: "הסנכרון הושלם", error: "", finishedAt: new Date().toISOString() });
  } catch (error) {
    await setSyncState({
      running: false,
      stage: "הסנכרון נעצר",
      error: error?.message || String(error),
      finishedAt: new Date().toISOString()
    });
  }
}
