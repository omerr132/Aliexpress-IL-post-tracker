(function () {
  "use strict";

  const syncButton = document.getElementById("syncButton");
  const statusText = document.getElementById("statusText");
  const statusDot = document.getElementById("statusDot");
  const lastSync = document.getElementById("lastSync");
  const errorText = document.getElementById("errorText");
  const stats = document.getElementById("stats");
  const shipmentsContainer = document.getElementById("shipments");
  const unresolvedContainer = document.getElementById("unresolved");

  function escapeHtml(value) {
    return String(value || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function formatDate(value) {
    if (!value) return "";
    try {
      return new Intl.DateTimeFormat("he-IL", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
    } catch (_) {
      return value;
    }
  }

  function productHtml(product, order) {
    const image = product.imageUrl
      ? `<img src="${escapeHtml(product.imageUrl)}" alt="">`
      : `<div class="image-placeholder">📦</div>`;
    return `
      <a class="product" href="${escapeHtml(product.itemUrl || order.detailsUrl || "#")}" target="_blank" rel="noreferrer">
        ${image}
        <span>
          <strong>${escapeHtml(product.title || "מוצר ללא שם")}</strong>
          <small>הזמנה ${escapeHtml(order.orderId)}</small>
        </span>
      </a>`;
  }

  function shipmentHtml(shipment) {
    const products = shipment.orders.flatMap((order) =>
      (order.products?.length ? order.products : [{ title: "מוצר מהזמנה " + order.orderId }])
        .map((product) => productHtml(product, order))
    ).join("");

    const primaryCode = shipment.codes[0] || "—";
    return `
      <article class="shipment ${shipment.orders.length ? "matched" : "unmatched"}">
        <div class="shipment-head">
          <div>
            <span class="badge ${shipment.status}">${escapeHtml(ParcelCore.statusLabel(shipment.status))}</span>
            <h3>${escapeHtml(primaryCode)}</h3>
          </div>
          <span class="match-state">${shipment.orders.length ? "זוהה" : "עדיין לא זוהה"}</span>
        </div>
        <dl>
          ${shipment.shelf ? `<div><dt>מדף</dt><dd>ג ${escapeHtml(shipment.shelf)}</dd></div>` : ""}
          ${shipment.pickupCode ? `<div><dt>קוד איסוף</dt><dd>${escapeHtml(shipment.pickupCode)}</dd></div>` : ""}
          ${shipment.location ? `<div><dt>מיקום</dt><dd>${escapeHtml(shipment.location)}</dd></div>` : ""}
          <div><dt>מקור</dt><dd>${escapeHtml(shipment.sender)}</dd></div>
          ${shipment.receivedAt ? `<div><dt>התקבל</dt><dd>${escapeHtml(shipment.receivedAt)}</dd></div>` : ""}
        </dl>
        <div class="products">${products || `<p class="empty-inline">לא נמצאה עדיין הזמנה עם אותו מספר מעקב.</p>`}</div>
      </article>`;
  }

  function render(data) {
    const db = data.db || { orders: [], shipments: [] };
    const syncState = data.syncState || {};
    const shipments = ParcelCore.collapseShipments(db.shipments);
    const matches = ParcelCore.matchShipments(db.orders, shipments)
      .sort((a, b) => Number(Boolean(b.orders.length)) - Number(Boolean(a.orders.length)));
    const unresolved = db.orders.filter((order) => !order.trackingNumbers?.length);
    const matched = matches.filter((shipment) => shipment.orders.length);

    statusText.textContent = syncState.stage || (db.lastSyncAt ? "הסנכרון הושלם" : "טרם בוצע סנכרון");
    statusDot.className = `dot ${syncState.running ? "running" : syncState.error ? "failed" : db.lastSyncAt ? "ok" : ""}`;
    syncButton.disabled = Boolean(syncState.running);
    syncButton.textContent = syncState.running ? "מסנכרן…" : "סנכרון עכשיו";
    lastSync.textContent = db.lastSyncAt ? `סנכרון אחרון: ${formatDate(db.lastSyncAt)}` : "";
    errorText.hidden = !syncState.error;
    errorText.textContent = syncState.error || "";

    stats.innerHTML = `
      <div><strong>${db.orders.length}</strong><span>הזמנות</span></div>
      <div><strong>${shipments.length}</strong><span>משלוחים מהודעות</span></div>
      <div><strong>${matched.length}</strong><span>התאמות</span></div>
      <div><strong>${unresolved.length}</strong><span>חסרי מספר מעקב</span></div>`;

    shipmentsContainer.innerHTML = matches.length
      ? matches.map(shipmentHtml).join("")
      : `<div class="empty">לא נמצאו עדיין הודעות משלוחים. לחץ על „סנכרון עכשיו”.</div>`;

    unresolvedContainer.innerHTML = unresolved.length
      ? unresolved.map((order) => `
          <article class="order-row">
            <div><strong>${escapeHtml(order.products?.[0]?.title || "הזמנה " + order.orderId)}</strong><small>${escapeHtml(order.date || "")}</small></div>
            <span>${escapeHtml(order.status || "ממתין")}</span>
          </article>`).join("")
      : `<div class="empty">לכל ההזמנות הידועות יש מספר מעקב.</div>`;
  }

  async function load() {
    render(await chrome.storage.local.get(["db", "syncState"]));
  }

  syncButton.addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ type: "START_SYNC" });
    await load();
  });

  document.querySelectorAll("[data-url]").forEach((button) => {
    button.addEventListener("click", () => chrome.runtime.sendMessage({ type: "OPEN_URL", url: button.dataset.url }));
  });

  chrome.storage.onChanged.addListener((_changes, area) => {
    if (area === "local") load();
  });

  load();
})();
