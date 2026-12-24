const fs = require("fs");
const path = require("path");
const config = require("./config");

const dataDir = path.join(__dirname, "..", "data");
const dbPath = path.join(dataDir, "state.json");

const DEFAULT_BUTTON_LABELS = {
  menu_order: "👍 লাইক অর্ডার",
  menu_deposit: "💰 টাকা যোগ",
  menu_profile: "👤 প্রোফাইল",
  menu_my_orders: "🧾 অর্ডার হিস্ট্রি",
  menu_support: "🆘 সাপোর্ট",
  admin_panel: "🛠 অ্যাডমিন প্যানেল",

  nav_back: "⬅️ ব্যাক",
  nav_home: "🏠 হোম",
  nav_next: "➡️ নেক্সট",
  back_main: "⬅️ ব্যাক",
  back_admin: "⬅️ অ্যাডমিন ব্যাক",

  server_BD: "🇧🇩 BD",
  server_IND: "🇮🇳 IND",
  server_SG: "🇸🇬 SG",
  server_BR: "🇧🇷 BR",
  server_MENA: "🕌 MENA",
  server_NA: "🇺🇸 NA",

  adm_users: "👥 ইউজার ম্যানেজমেন্ট",
  adm_products: "👍 লাইক প্যাকেজ",
  adm_payments: "💳 বিকাশ/নগদ এডিট",
  adm_api_bal: "🔌 API ব্যালেন্স",
  adm_broadcast: "📢 ব্রডকাস্ট",
  adm_groups: "👥 গ্রুপ সেটিংস",
  adm_support: "🆘 সাপোর্ট এডিট",
  adm_buttons: "✏️ বাটন কাস্টমাইজ",
  adm_backup: "💾 ব্যাকআপ পাঠান",
};

function defaultState() {
  return {
    settings: {
      brandName: "ISRAFILXSHOP",
      bkashNumber: "01700000000",
      nagadNumber: "01800000000",
      supportUserId: config.defaultSupportId,
      supportUsername: config.defaultSupportUsername,
      whatsappNumber: config.defaultWhatsappNumber,
      supportNote: "দ্রুত সমাধানের জন্য অর্ডার নম্বর বা Transaction ID দিন।",
      publicGroupId: config.publicGroupId,
      privateGroupId: config.privateGroupId,
      buttonLabels: { ...DEFAULT_BUTTON_LABELS },
    },
    users: {},
    products: [
      {
        id: "prod_plk_01",
        name: "২২০ লাইক (১ দিন)",
        apiPackageId: "FF-PLK-01D",
        category: "profile-like",
        regions: ["ALL"],
        price: 5,
        active: true,
      },
    ],
    deposits: {},
    orders: {},
    likeLocks: {},
    usedTxnIds: [],
    sessions: {},
    lastLowAlertAt: 0,
  };
}

function ensureDb() {
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(dbPath)) {
    fs.writeFileSync(dbPath, JSON.stringify(defaultState(), null, 2));
  }
}

function loadState() {
  ensureDb();
  try {
    const raw = fs.readFileSync(dbPath, "utf8");
    const parsed = JSON.parse(raw);
    const def = defaultState();
    return {
      ...def,
      ...parsed,
      settings: {
        ...def.settings,
        ...(parsed.settings || {}),
        buttonLabels: {
          ...DEFAULT_BUTTON_LABELS,
          ...(parsed.settings?.buttonLabels || {}),
        },
      },
    };
  } catch {
    return defaultState();
  }
}

function saveState(state) {
  ensureDb();
  fs.writeFileSync(dbPath, JSON.stringify(state, null, 2));
}

function getButtonLabel(state, key) {
  const custom = state?.settings?.buttonLabels?.[key];
  if (typeof custom === "string" && custom.trim()) return custom.trim();
  return DEFAULT_BUTTON_LABELS[key] || key;
}

function getUser(state, telegramUser) {
  const id = String(telegramUser.id);
  if (!state.users[id]) {
    state.users[id] = {
      id: telegramUser.id,
      name: [telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(" ") || "User",
      username: telegramUser.username ? `@${telegramUser.username}` : "নেই",
      balance: 0,
      role: config.ownerIds.includes(telegramUser.id) ? "admin" : "user",
      blocked: false,
      resellerDiscountPct: 0,
      resellerPrices: {},
      totalOrders: 0,
      totalLikes: 0,
      joinedAt: new Date().toISOString(),
    };
    saveState(state);
  } else {
    state.users[id].name =
      [telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(" ") ||
      state.users[id].name;
    state.users[id].username = telegramUser.username
      ? `@${telegramUser.username}`
      : state.users[id].username;
  }
  return state.users[id];
}

function isAdmin(state, userId) {
  const numId = Number(userId);
  if (config.ownerIds.includes(numId)) return true;
  const u = state.users[String(numId)];
  return Boolean(u && u.role === "admin" && !u.blocked);
}

function getProductPriceForUser(product, user) {
  if (user.role === "reseller") {
    const custom = user.resellerPrices?.[product.id];
    if (typeof custom === "number" && custom >= 0) return custom;
    if (user.resellerDiscountPct > 0) {
      return Math.max(
        0,
        Number((product.price * (1 - user.resellerDiscountPct / 100)).toFixed(2))
      );
    }
  }
  return Number(product.price);
}

module.exports = {
  DEFAULT_BUTTON_LABELS,
  loadState,
  saveState,
  getButtonLabel,
  getUser,
  isAdmin,
  getProductPriceForUser,
};
