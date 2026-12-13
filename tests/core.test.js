const assert = require("assert");
const core = require("../core.js");

const israelPost = "Israel_Post said: שלום לקוח, משלוח RS1234567890Y ג 493 שנשלח מחו\"ל ממתין בסניף מרכזי. תודה. Received on December 10, 2026 at 11:03 AM.";
const hfd = "052-000-0000 said: ההזמנה שלך מ עלי אקספרס שמספרה 99727677 AP00100280991983 בדרכה למחסני ההפצה שלנו. Received on December 8, 2026 at 4:04 PM.";
const irrelevant = "Bank said: קוד האימות הוא 123456. Received on December 8, 2026 at 4:04 PM.";

const postParsed = core.parseShipmentLabel(israelPost);
assert.deepStrictEqual(postParsed.codes, ["RS1234567890Y"]);
assert.strictEqual(postParsed.shelf, "493");
assert.strictEqual(postParsed.status, "ready_for_pickup");

const hfdParsed = core.parseShipmentLabel(hfd);
assert.deepStrictEqual(hfdParsed.codes.sort(), ["99727677", "AP00100280991983"].sort());
assert.strictEqual(hfdParsed.status, "in_transit");
assert.strictEqual(core.parseShipmentLabel(irrelevant), null);

const orders = [{ orderId: "1", trackingNumbers: ["AP00100280991983"], products: [{ title: "Demo" }] }];
const matched = core.matchShipments(orders, [hfdParsed]);
assert.strictEqual(matched[0].orders.length, 1);

const postTransit = core.parseShipmentLabel("Israel_Post said: משלוח RS1234567890Y מחו\"ל בדרכו לארץ. Received on December 3, 2026 at 8:36 AM.");
const postReminder = core.parseShipmentLabel("Israel_Post said: להזכירך-משלוח RS1234567890Y ג 493 עדיין ממתין לך ביחידת הדואר. Received on December 11, 2026 at 7:11 AM.");
const collapsedPost = core.collapseShipments([postTransit, postParsed, postReminder]);
assert.strictEqual(collapsedPost.length, 1);
assert.strictEqual(collapsedPost[0].status, "ready_for_pickup");
assert.strictEqual(collapsedPost[0].shelf, "493");
assert.strictEqual(collapsedPost[0].receivedAt, "December 11, 2026 at 7:11 AM");

const hfdDelivered = core.parseShipmentLabel("052-000-0000 said: משלוח 99727677 מעלי אקספרס נמסר הרגע. Received on December 12, 2026 at 4:04 PM.");
const collapsedHfd = core.mergeShipments([], [hfdParsed, hfdDelivered]);
assert.strictEqual(collapsedHfd.length, 1);
assert.deepStrictEqual(collapsedHfd[0].codes.sort(), ["99727677", "AP00100280991983"].sort());
assert.strictEqual(collapsedHfd[0].status, "delivered");

console.log("core tests passed");
