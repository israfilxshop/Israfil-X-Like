function formatMoney(value) {
  const num = Number(value);
  if (Number.isNaN(num)) return "৳০";
  return Number.isInteger(num) ? `৳${num}` : `৳${num.toFixed(2)}`;
}

function extractNumericBalance(apiResponse) {
  const d = apiResponse?.data || apiResponse || {};
  const keys = ["balance", "wallet", "credit", "funds", "amount"];
  for (const key of keys) {
    const raw = d[key];
    if (typeof raw === "boolean" || raw === null || raw === undefined) continue;
    const num = Number(raw);
    if (!Number.isNaN(num)) return num;
  }
  return null;
}

function formatApiBalanceMessage(apiResponse) {
  const num = extractNumericBalance(apiResponse);
  if (num === null) {
    return [
      "🔌 ISRAFILXSHOP — API ব্যালেন্স",
      "",
      "বর্তমানে সার্ভার থেকে ব্যালেন্সের হিসাব পাওয়া যায়নি। কিছুক্ষণ পর আবার চেষ্টা করুন।",
    ].join("\n");
  }
  return [
    "🔌 ISRAFILXSHOP — API ব্যালেন্স",
    "",
    `💰 বর্তমান ব্যালেন্স: ${formatMoney(num)}`,
    "📡 সংযোগ: স্বাভাবিক",
  ].join("\n");
}

function formatWelcomeMessage(user) {
  return [
    "✨ **ISRAFILXSHOP**-এ আপনাকে স্বাগতম!",
    "",
    `👤 প্রিয় ${user.name}, নিচের সহজ ধাপে লাইক সেবা নিন।`,
    "",
    "• **টাকা যোগ:** বিকাশ/নগদে পাঠিয়ে নম্বর, TxnID ও পরিমাণ দিন (অ্যাডমিন কনফার্ম করলে যোগ হবে)।",
    "• **লাইক অর্ডার:** প্যাকেজ ও UID দিন, সার্ভার বেছে কনফার্ম করুন।",
    "• **দৈনিক নিয়ম:** দিনে ১টি অর্ডার; প্রতিদিন **ভোর ৫:০০ AM (BD)**-এ রিফ্রেশ হয়।",
    "",
    `💰 ব্যালেন্স: ${formatMoney(user.balance)}`,
  ].join("\n");
}

function formatUserProfile(user, lockedToday = false, nextResetText = "") {
  return [
    "👤 আপনার প্রোফাইল — ISRAFILXSHOP",
    "",
    `📛 নাম: ${user.name}`,
    `🔗 ইউজারনেম: ${user.username}`,
    `🎖 অ্যাকাউন্ট: ${user.role === "reseller" ? "রিসেলার" : user.role === "admin" ? "অ্যাডমিন" : "সাধারণ ইউজার"}`,
    "",
    `💰 ব্যালেন্স: ${formatMoney(user.balance)}`,
    `📦 মোট অর্ডার: ${user.totalOrders || 0}`,
    `👍 মোট লাইক: ${user.totalLikes || 0}`,
    ...(user.role === "reseller" ? [`🏷 ডিসকাউন্ট: ${user.resellerDiscountPct || 0}%`] : []),
    "",
    `🕒 আজকের কোটা: ${lockedToday ? `ব্যবহৃত (${nextResetText} পর রিফ্রেশ)` : "উপলব্ধ"}`,
  ].join("\n");
}

function formatOrderPreview({ productName, price, uid, server, playerName, beforeLikes }) {
  return [
    "📋 ISRAFILXSHOP — অর্ডার নিশ্চিত করুন",
    "",
    `👤 প্লেয়ার: ${playerName || "প্লেয়ার"}`,
    `🆔 UID: ${uid}`,
    `🌍 সার্ভার: ${server}`,
    `👍 বর্তমান লাইক: ${beforeLikes ?? "—"}`,
    "",
    `📦 প্যাকেজ: ${productName}`,
    `💳 কাটা হবে: ${formatMoney(price)}`,
    "",
    "সব ঠিক থাকলে নিচে **অর্ডার দিন** চাপুন।",
  ].join("\n");
}

function formatOrderCompleteReport(order, apiData = {}) {
  const beforeLikes = apiData.before_likes ?? order.beforeLikes ?? "—";
  const addedLikes = apiData.added_likes ?? order.addedLikes ?? "—";
  const afterLikes = apiData.after_likes ?? order.afterLikes ?? "—";

  return [
    "✅ ISRAFILXSHOP — লাইক ডেলিভারি সম্পন্ন",
    "",
    `👤 প্লেয়ার: ${order.playerName || "প্লেয়ার"}`,
    `🆔 UID: ${order.uid}`,
    `🌍 সার্ভার: ${order.server}`,
    "",
    `👍 আগের লাইক: ${beforeLikes}`,
    `➕ যোগ হয়েছে: ${addedLikes}`,
    `📊 বর্তমান লাইক: ${afterLikes}`,
    "",
    `💳 ব্যালেন্স ব্যবহার: ${formatMoney(order.price)}`,
    "🕒 পরবর্তী রিফ্রেশ: প্রতিদিন ভোর ৫:০০ AM (BD)",
  ].join("\n");
}

module.exports = {
  formatMoney,
  extractNumericBalance,
  formatApiBalanceMessage,
  formatWelcomeMessage,
  formatUserProfile,
  formatOrderPreview,
  formatOrderCompleteReport,
};
