require("dotenv").config();

function parseIds(raw) {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number)
    .filter((n) => !Number.isNaN(n));
}

function toNumOrNull(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return null;
  const n = Number(raw);
  return Number.isNaN(n) ? null : n;
}

module.exports = {
  botToken: process.env.BOT_TOKEN,
  ownerIds: parseIds(process.env.ADMIN_IDS),
  publicGroupId: toNumOrNull(process.env.PUBLIC_GROUP_ID),
  privateGroupId: toNumOrNull(process.env.PRIVATE_GROUP_ID),
  defaultSupportId: toNumOrNull(process.env.SUPPORT_USER_ID) || 0,
  defaultSupportUsername: (process.env.SUPPORT_USERNAME || "IsrafilxShop").replace(/^@/, ""),
  defaultWhatsappNumber: (process.env.WHATSAPP_NUMBER || "").replace(/[^\d]/g, ""),
  apiBaseUrl: (
    process.env.API_BASE_URL ||
    "https://glory-diamond-bazaar-gaming-shop-bd.ai.studio/api/public/v1"
  ).replace(/\/+$/, ""),
  apiKey: process.env.API_KEY,
  webhookSecret: process.env.WEBHOOK_SECRET || "",
  lowApiBalanceAlert: Number(process.env.LOW_API_BALANCE_ALERT || 30),
  port: Number(process.env.PORT || 10000),
};
