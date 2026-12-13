(function (root, factory) {
  const api = factory();
  root.ParcelCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function cleanText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function normalizeCode(value) {
    return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  }

  function unique(values) {
    return [...new Set(values.filter(Boolean))];
  }

  function hashText(value) {
    let hash = 2166136261;
    const text = String(value || "");
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  function extractCodes(text) {
    const source = String(text || "");
    const codes = [];
    const alphaNumeric = /\b[A-Z]{1,5}\d{8,20}[A-Z]{0,3}\b/gi;
    let match;
    while ((match = alphaNumeric.exec(source))) {
      const code = normalizeCode(match[0]);
      if (code.length >= 10) codes.push(code);
    }

    const localNumber = /(?:משלוח|חבילה|הזמנה|שמספרה|מספר(?:ו|ה)?)\s*(?:Epost\s*)?(?:מספר\s*)?[:#]?\s*(\d{8,12})\b/gi;
    while ((match = localNumber.exec(source))) codes.push(normalizeCode(match[1]));

    return unique(codes);
  }

  function shipmentStatus(text) {
    const value = String(text || "");
    if (/נמסר|delivered/i.test(value)) return "delivered";
    if (/ממתין|ready for pickup|לאיסופ/i.test(value)) return "ready_for_pickup";
    if (/תגיע היום|out for delivery|יצא להפצה/i.test(value)) return "out_for_delivery";
    if (/בדרכו|בדרכה|בדרך|הגיע לארץ|in transit/i.test(value)) return "in_transit";
    return "unknown";
  }

  function parseShipmentLabel(label) {
    const raw = String(label || "");
    if (!raw || /^You said:/i.test(raw)) return null;

    const saidAt = raw.indexOf(" said:");
    if (saidAt < 1) return null;
    const sender = cleanText(raw.slice(0, saidAt));
    const receivedMarker = raw.lastIndexOf(". Received on ");
    const body = raw.slice(saidAt + 6, receivedMarker > saidAt ? receivedMarker : raw.length).trim();
    const receivedAt = receivedMarker > saidAt
      ? raw.slice(receivedMarker + ". Received on ".length).replace(/\.\s*$/, "").trim()
      : "";

    if (!/(משלוח|חבילה|AliExpress|עלי אקספרס|דואר ישראל|HFD|Epost)/i.test(body)) return null;
    const codes = extractCodes(body);
    if (!codes.length) return null;

    const shelfMatch = body.match(/(?:^|\s)ג\s*(\d{1,6})(?:\s|$)/);
    const pickupMatch = body.match(/קוד\s+(?:לקבלת\s+החבילה|איסוף)?\s*[:\-]?\s*(\d{4,8})/i);
    const locationMatch = body.match(/ממתין\s+(?:ב|ביחידת\s+הדואר[-–]?\s*)(.+?)(?=\s+למידע|\s+לאחר\s+קבלת|\.\s|$)/i);
    const status = shipmentStatus(body);
    const id = hashText([sender, receivedAt, ...codes, status, shelfMatch?.[1] || ""].join("|"));

    return {
      id,
      sender,
      codes,
      shelf: shelfMatch?.[1] || "",
      pickupCode: pickupMatch?.[1] || "",
      location: cleanText(locationMatch?.[1] || ""),
      status,
      receivedAt
    };
  }

  function mergeById(existing, incoming) {
    const map = new Map((existing || []).map((item) => [item.id, item]));
    for (const item of incoming || []) {
      if (!item?.id) continue;
      map.set(item.id, { ...(map.get(item.id) || {}), ...item });
    }
    return [...map.values()];
  }

  function collapseShipments(shipments) {
    const groups = [];

    for (const shipment of shipments || []) {
      if (!shipment) continue;
      const codes = new Set((shipment.codes || []).map(normalizeCode).filter(Boolean));
      const matching = [];

      for (let i = 0; i < groups.length; i += 1) {
        if ([...codes].some((code) => groups[i].codes.has(code))) matching.push(i);
      }

      if (!matching.length) {
        groups.push({ codes, records: [shipment] });
        continue;
      }

      const target = groups[matching[0]];
      target.records.push(shipment);
      for (const code of codes) target.codes.add(code);

      for (let i = matching.length - 1; i >= 1; i -= 1) {
        const extra = groups[matching[i]];
        target.records.push(...extra.records);
        for (const code of extra.codes) target.codes.add(code);
        groups.splice(matching[i], 1);
      }
    }

    return groups.map((group) => {
      const ordered = group.records.map((record, index) => {
        const parsed = Date.parse(record.receivedAt || "");
        return { record, time: Number.isFinite(parsed) ? parsed : index };
      }).sort((a, b) => a.time - b.time);
      const latest = ordered[ordered.length - 1]?.record || {};
      const newestValue = (field, predicate = Boolean) => {
        for (let i = ordered.length - 1; i >= 0; i -= 1) {
          const value = ordered[i].record[field];
          if (predicate(value)) return value;
        }
        return "";
      };
      const codes = [...group.codes];

      return {
        ...latest,
        id: hashText(codes.slice().sort().join("|")),
        codes,
        sender: newestValue("sender"),
        shelf: newestValue("shelf"),
        pickupCode: newestValue("pickupCode"),
        location: newestValue("location"),
        status: newestValue("status", (value) => value && value !== "unknown") || "unknown",
        receivedAt: newestValue("receivedAt")
      };
    });
  }

  function mergeShipments(existing, incoming) {
    return collapseShipments([...(existing || []), ...(incoming || [])]);
  }

  function matchShipments(orders, shipments) {
    return (shipments || []).map((shipment) => {
      const shipmentCodes = new Set((shipment.codes || []).map(normalizeCode));
      const matchedOrders = (orders || []).filter((order) =>
        (order.trackingNumbers || []).some((code) => shipmentCodes.has(normalizeCode(code)))
      );
      return { ...shipment, orders: matchedOrders };
    });
  }

  function statusLabel(status) {
    return {
      ready_for_pickup: "ממתין לאיסוף",
      out_for_delivery: "בדרך למסירה",
      in_transit: "בדרך",
      delivered: "נמסר",
      unknown: "סטטוס לא ידוע"
    }[status] || "סטטוס לא ידוע";
  }

  return {
    cleanText,
    collapseShipments,
    extractCodes,
    hashText,
    matchShipments,
    mergeById,
    mergeShipments,
    normalizeCode,
    parseShipmentLabel,
    shipmentStatus,
    statusLabel,
    unique
  };
});
