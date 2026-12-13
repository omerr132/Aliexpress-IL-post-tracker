(function () {
  "use strict";

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function cleanText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function orderIdFromUrl(url) {
    try {
      const parsed = new URL(url);
      return parsed.searchParams.get("tradeOrderId") || parsed.searchParams.get("orderId") || "";
    } catch (_) {
      return "";
    }
  }

  function backgroundImageUrl(element) {
    if (!element) return "";
    const value = element.style?.backgroundImage || getComputedStyle(element).backgroundImage || "";
    const match = value.match(/^url\(["']?(.*?)["']?\)$/i);
    return match?.[1] || "";
  }

  function productImageUrl(link) {
    const image = link.querySelector("img");
    if (image) {
      return image.currentSrc || image.src || image.getAttribute("data-src") || "";
    }
    return backgroundImageUrl(
      link.querySelector(".order-item-content-img") || link.querySelector('[style*="background-image"]')
    );
  }

  function orderDate(card) {
    const headerText = cleanText(card.querySelector(".order-item-header-right-info")?.innerText || card.innerText);
    return headerText.match(/Date\s*:\s*([A-Z][a-z]{2}\s+\d{1,2},\s+\d{4})/i)?.[1] || "";
  }

  function orderDateTime(card) {
    const parsed = Date.parse(orderDate(card));
    return Number.isFinite(parsed) ? parsed : NaN;
  }

  function viewMoreOrdersButton() {
    return [...document.querySelectorAll("button")].find((button) =>
      /^(View orders|הצג הזמנות|הצגת הזמנות)$/i.test(cleanText(button.innerText || button.getAttribute("aria-label")))
    );
  }

  async function waitForOrderCards() {
    for (let i = 0; i < 60; i += 1) {
      const cards = [...document.querySelectorAll(".order-item")];
      if (cards.length) return cards;
      await sleep(250);
    }
    throw new Error("AliExpress לא סיים לטעון את רשימת ההזמנות.");
  }

  async function loadOrdersSince(cutoffTime) {
    let cards = await waitForOrderCards();

    for (let load = 0; load < 20; load += 1) {
      const datedCards = cards.map(orderDateTime).filter(Number.isFinite);
      const oldestTime = datedCards.length ? Math.min(...datedCards) : Infinity;
      if (oldestTime <= cutoffTime) return cards;

      const button = viewMoreOrdersButton();
      if (!button || button.disabled) return cards;

      const previousCount = cards.length;
      button.click();
      for (let i = 0; i < 40; i += 1) {
        await sleep(250);
        cards = [...document.querySelectorAll(".order-item")];
        if (cards.length > previousCount) break;
      }

      if (cards.length <= previousCount) {
        throw new Error("AliExpress לא הצליח לטעון הזמנות ישנות יותר. נסה שוב.");
      }
    }

    throw new Error("נדרשו יותר מדי עמודים כדי להגיע לחודשיים האחרונים.");
  }

  function extractOrders(cutoffTime = 0) {
    const cards = [...document.querySelectorAll(".order-item")];
    return cards.map((card) => {
      const links = [...card.querySelectorAll("a[href]")];
      const trackingLink = links.find((link) => /\/p\/tracking\/index\.html/i.test(link.href));
      const detailsLink = links.find((link) => /\/p\/order\/detail\.html/i.test(link.href));
      const orderId = orderIdFromUrl(trackingLink?.href || detailsLink?.href || "") ||
        (card.innerText.match(/Ref\.\s*Number\s*:\s*(\d+)/i)?.[1] || "");

      const groupedProducts = new Map();
      for (const link of links.filter((item) => /\/item\/\d+/i.test(item.href))) {
        const key = link.href.split("?")[0];
        const title = cleanText(link.innerText || link.getAttribute("title"));
        const current = groupedProducts.get(key) || { title: "", itemUrl: key, imageUrl: "" };
        if (title.length > current.title.length) current.title = title;
        const imageUrl = productImageUrl(link);
        if (imageUrl && !current.imageUrl) current.imageUrl = imageUrl;
        groupedProducts.set(key, current);
      }

      const products = [...groupedProducts.values()].filter((product) => product.title);
      if (products.length === 1 && !products[0].imageUrl) {
        const visual = card.querySelector(".order-item-content-img") || card.querySelector('img[alt="title img"]');
        products[0].imageUrl = visual?.currentSrc || visual?.src || backgroundImageUrl(visual);
      }

      const text = cleanText(card.innerText);
      const date = orderDate(card);
      const purchasedAt = Number.isFinite(Date.parse(date)) ? new Date(date).toISOString() : "";
      const quantity = text.match(/\bx\s*(\d+)\b/i)?.[1] || "1";
      const status = cleanText(card.innerText.split("\n")[0]);
      const trackingUrl = trackingLink?.href || (orderId
        ? `https://www.aliexpress.com/p/tracking/index.html?_addShare=no&_login=yes&tradeOrderId=${encodeURIComponent(orderId)}`
        : "");

      return {
        id: orderId,
        orderId,
        date,
        purchasedAt,
        status,
        quantity,
        detailsUrl: detailsLink?.href || "",
        trackingUrl,
        products,
        trackingNumbers: []
      };
    }).filter((order) => {
      if (!order.orderId) return false;
      const purchased = Date.parse(order.purchasedAt || order.date || "");
      return !Number.isFinite(purchased) || purchased >= cutoffTime;
    });
  }

  async function extractRecentOrders(config) {
    const cutoffTime = Date.parse(config?.cutoffAt || "") || 0;
    await loadOrdersSince(cutoffTime);
    return extractOrders(cutoffTime);
  }

  function extractTracking() {
    const text = document.body.innerText || "";
    const trackingNumbers = [];
    const expression = /Tracking\s+number\s*[:：]\s*([A-Z0-9-]{6,50})/gi;
    let match;
    while ((match = expression.exec(text))) trackingNumbers.push(match[1].toUpperCase());

    const carrier = text.match(/AliExpress[^:\n]{0,80}\s*[:：]\s*([^\n]+)/i)?.[1]?.trim() || "";
    let status = "unknown";
    if (/Package delivered|Delivered/i.test(text)) status = "delivered";
    else if (/Ready for pickup|ready for pickup/i.test(text)) status = "ready_for_pickup";
    else if (/Out for delivery/i.test(text)) status = "out_for_delivery";
    else if (/In transit|Customs|arrived/i.test(text)) status = "in_transit";

    return {
      trackingNumbers: [...new Set(trackingNumbers)],
      carrier,
      trackingStatus: status
    };
  }

  function conversationRows() {
    return [...document.querySelectorAll("mws-conversation-list-item")];
  }

  function rowName(row) {
    return cleanText(row.querySelector(".conversation-name")?.textContent || row.querySelector("h2")?.textContent);
  }

  function rowMatches(row, configuredSenders) {
    const name = rowName(row).toLowerCase();
    const text = cleanText(row.innerText);
    if ((configuredSenders || []).some((sender) => name === String(sender).toLowerCase())) return true;
    return /(AliExpress|עלי אקספרס|HFD|Epost|דואר ישראל)/i.test(text);
  }

  async function waitForConversationRows() {
    for (let i = 0; i < 60; i += 1) {
      const rows = conversationRows();
      if (rows.length) return rows;
      await sleep(250);
    }
    throw new Error("Google Messages לא סיים לטעון את רשימת השיחות. נסה שוב בעוד כמה שניות.");
  }

  async function waitForMessages(previousUrl, expectedSender) {
    const senderPrefix = `${expectedSender} said:`.toLowerCase();
    for (let i = 0; i < 60; i += 1) {
      const labels = [...document.querySelectorAll('[aria-label*=" said:"]')]
        .map((message) => message.getAttribute("aria-label") || "");
      const hasExpectedMessages = labels.some((label) => label.toLowerCase().startsWith(senderPrefix));
      if (hasExpectedMessages && (location.href !== previousUrl || i > 3)) return;
      await sleep(250);
    }
    throw new Error(`לא ניתן היה לקרוא את השיחה עם ${expectedSender}.`);
  }

  async function clickLoadMore(maxLoads) {
    for (let i = 0; i < maxLoads; i += 1) {
      const button = [...document.querySelectorAll("button")].find((item) =>
        /Load more messages|טעינת הודעות נוספות/i.test(cleanText(item.innerText || item.getAttribute("aria-label")))
      );
      if (!button || button.disabled) return;
      button.click();
      await sleep(700);
    }
  }

  async function extractMessageLabels(config) {
    const senders = config?.senders || [];
    const maxLoads = Number(config?.maxLoads || 1);
    const initialRows = await waitForConversationRows();
    const targetNames = [...new Set(
      initialRows.filter((row) => rowMatches(row, senders)).map(rowName).filter(Boolean)
    )];
    const labels = new Set();
    const scannedSenders = [];

    if (!targetNames.length) {
      throw new Error("לא נמצאו ברשימת השיחות דואר ישראל או HFD.");
    }

    for (const targetName of targetNames) {
      const rows = await waitForConversationRows();
      const row = rows.find((candidate) => rowName(candidate) === targetName);
      if (!row) continue;
      const clickable = row.querySelector('[role="option"]') || row;
      const previousUrl = location.href;
      clickable.click();
      await waitForMessages(previousUrl, targetName);
      await clickLoadMore(maxLoads);
      scannedSenders.push(targetName);

      for (const message of document.querySelectorAll('[aria-label*=" said:"]')) {
        const label = message.getAttribute("aria-label") || "";
        if (label && !/^You said:/i.test(label)) labels.add(label);
      }
    }

    if (!labels.size) {
      throw new Error("השיחות נמצאו, אך Google Messages עדיין לא חשף את ההודעות לקריאה.");
    }

    return { labels: [...labels], scannedSenders: [...new Set(scannedSenders)] };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "EXTRACT_ORDERS") {
      extractRecentOrders(message.config)
        .then((orders) => sendResponse({ ok: true, orders }))
        .catch((error) => sendResponse({ ok: false, error: error.message }));
      return true;
    }

    if (message?.type === "EXTRACT_TRACKING") {
      sendResponse({ ok: true, tracking: extractTracking() });
      return false;
    }

    if (message?.type === "EXTRACT_MESSAGES") {
      extractMessageLabels(message.config)
        .then((result) => sendResponse({ ok: true, ...result }))
        .catch((error) => sendResponse({ ok: false, error: error.message }));
      return true;
    }

    return false;
  });
})();
