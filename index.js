const crypto = require("crypto");
const express = require("express");
const { Telegraf, Markup } = require("telegraf");
const config = require("./config");
const { getResetCycleKey, getNextResetInfo } = require("./cycle");
const {
  DEFAULT_BUTTON_LABELS,
  loadState,
  saveState,
  getButtonLabel,
  getUser,
  isAdmin,
  getProductPriceForUser,
} = require("./db");
const api = require("./api");
const { sendPublicGroup, sendPrivateGroup } = require("./notifier");
const kb = require("./keyboards");
const {
  formatMoney,
  extractNumericBalance,
  formatApiBalanceMessage,
  formatWelcomeMessage,
  formatUserProfile,
  formatOrderPreview,
  formatOrderCompleteReport,
} = require("./formatters");

const bot = new Telegraf(config.botToken);

async function typing(ctx) {
  try {
    await ctx.sendChatAction("typing");
  } catch {}
}

function ensureAdmin(ctx, state) {
  if (!isAdmin(state, ctx.from.id)) {
    if (ctx.callbackQuery) {
      ctx
        .answerCbQuery("এই প্যানেলটি শুধুমাত্র অনুমোদিত অ্যাডমিনের জন্য।", { show_alert: true })
        .catch(() => {});
    }
    return false;
  }
  return true;
}

function likeProductsOnly(state) {
  return (state.products || []).filter((p) => p.category === "profile-like" || !p.category);
}

function getLockKey(server, uid) {
  return `${getResetCycleKey()}:${server}:${String(uid).trim()}`;
}

async function checkLowApiBalance(state) {
  try {
    const profile = await api.getApiProfile();
    const bal = extractNumericBalance(profile);
    const now = Date.now();
    if (
      typeof bal === "number" &&
      bal <= config.lowApiBalanceAlert &&
      now - (state.lastLowAlertAt || 0) > 6 * 60 * 60 * 1000
    ) {
      state.lastLowAlertAt = now;
      saveState(state);
      await sendPrivateGroup(
        bot,
        `⚠️ API ব্যালেন্স সতর্কতা\n\nবর্তমান ব্যালেন্স: ${formatMoney(bal)}\nদ্রুত রিচার্জ করুন যাতে ইউজারদের অর্ডার না আটকায়।`
      );
    }
  } catch {}
}

async function showMainMenu(ctx, state, user, edit = false) {
  const text = formatWelcomeMessage(user);
  const opts = {
    parse_mode: "Markdown",
    ...kb.mainMenu(state, isAdmin(state, user.id)),
  };
  if (edit) {
    await ctx.editMessageText(text, opts).catch(() => ctx.reply(text, opts));
  } else {
    await ctx.reply(text, opts);
  }
}

bot.start(async (ctx) => {
  await typing(ctx);
  const state = loadState();
  const user = getUser(state, ctx.from);
  if (user.blocked) return ctx.reply("🚫 আপনার অ্যাকাউন্ট সাময়িকভাবে ব্লক করা হয়েছে।");
  await showMainMenu(ctx, state, user, false);
});

bot.action("main_menu", async (ctx) => {
  await typing(ctx);
  const state = loadState();
  const user = getUser(state, ctx.from);
  delete state.sessions[String(ctx.from.id)];
  saveState(state);
  await showMainMenu(ctx, state, user, true);
});

bot.action("menu_profile", async (ctx) => {
  const state = loadState();
  const user = getUser(state, ctx.from);
  const cycle = getResetCycleKey();
  const lockedToday = Object.keys(state.likeLocks || {}).some(
    (k) => k.startsWith(`${cycle}:`) && state.likeLocks[k]?.userId === user.id
  );
  const nextReset = getNextResetInfo();
  await ctx.editMessageText(
    formatUserProfile(user, lockedToday, nextReset.remainingText),
    Markup.inlineKeyboard([kb.navRow(state, "main_menu", "menu_order")])
  );
});

bot.action("menu_my_orders", async (ctx) => {
  const state = loadState();
  const list = Object.values(state.orders)
    .filter((o) => String(o.userId) === String(ctx.from.id))
    .slice(-5)
    .reverse();

  const text = list.length
    ? [
        "🧾 আপনার সাম্প্রতিক অর্ডার",
        "",
        ...list.map(
          (o) =>
            `• UID ${o.uid} (${o.server}) — ${formatMoney(o.price)} — ${
              o.status === "COMPLETED" ? "সম্পন্ন" : o.status === "REFUNDED" ? "রিফান্ড হয়েছে" : "প্রসেসিং"
            }`
        ),
      ].join("\n")
    : "📭 এখনো কোনো লাইক অর্ডার করেননি।";

  await ctx.editMessageText(
    text,
    Markup.inlineKeyboard([kb.navRow(state, "main_menu", "menu_order")])
  );
});

bot.action("menu_support", async (ctx) => {
  const state = loadState();
  const s = state.settings;
  const rows = [];
  const row = [];
  if (s.supportUsername) {
    row.push(Markup.button.url("💬 টেলিগ্রাম সাপোর্ট", `https://t.me/${s.supportUsername}`));
  }
  const waDigits = String(s.whatsappNumber || "").replace(/[^\d]/g, "");
  if (waDigits) {
    row.push(Markup.button.url("📱 হোয়াটসঅ্যাপ সাপোর্ট", `https://wa.me/${waDigits}`));
  }
  if (row.length) rows.push(row);
  rows.push(kb.navRow(state, "main_menu", null));

  await ctx.editMessageText(
    ["🆘 ISRAFILXSHOP সাপোর্ট সেন্টার", "", s.supportNote || "প্রয়োজনে নিচের বাটনে চাপ দিন।"].join("\n"),
    Markup.inlineKeyboard(rows)
  );
});

// ---------------- DEPOSIT FLOW ----------------
bot.action("menu_deposit", async (ctx) => {
  const state = loadState();
  await ctx.editMessageText(
    [
      "💰 টাকা যোগ করুন",
      "",
      `📱 বিকাশ: ${state.settings.bkashNumber}`,
      `📱 নগদ: ${state.settings.nagadNumber}`,
      "",
      "টাকা পাঠানোর পর নিচের মেথড বেছে নিন।",
    ].join("\n"),
    Markup.inlineKeyboard([
      [
        Markup.button.callback("📲 বিকাশ", "dep_method_bKash"),
        Markup.button.callback("📲 নগদ", "dep_method_Nagad"),
      ],
      kb.navRow(state, "main_menu", "dep_method_bKash"),
    ])
  );
});

bot.action(/dep_method_(.+)/, async (ctx) => {
  const method = ctx.match[1];
  const state = loadState();
  state.sessions[String(ctx.from.id)] = { step: "dep_sender", data: { method } };
  saveState(state);
  await ctx.editMessageText(
    `📲 ${method} বেছে নেওয়া হয়েছে।\n\nযে নম্বর থেকে টাকা পাঠিয়েছেন তা লিখুন।`,
    Markup.inlineKeyboard([kb.navRow(state, "menu_deposit", null)])
  );
});

// ---------------- ORDER FLOW ----------------
bot.action("menu_order", async (ctx) => {
  const state = loadState();
  const user = getUser(state, ctx.from);
  if (user.blocked) return ctx.answerCbQuery("আপনার অ্যাকাউন্ট ব্লক করা হয়েছে।", { show_alert: true });
  const prods = likeProductsOnly(state);
  await ctx.editMessageText(
    "👍 লাইক প্যাকেজ বেছে নিন:",
    kb.productsKeyboard(state, prods, user, getProductPriceForUser, 0)
  );
});

bot.action(/prod_page_(\d+)/, async (ctx) => {
  const page = Number(ctx.match[1]);
  const state = loadState();
  const user = getUser(state, ctx.from);
  const prods = likeProductsOnly(state);
  await ctx.editMessageText(
    "👍 লাইক প্যাকেজ বেছে নিন:",
    kb.productsKeyboard(state, prods, user, getProductPriceForUser, page)
  );
});

bot.action(/select_prod_(.+)/, async (ctx) => {
  const prodId = ctx.match[1];
  const state = loadState();
  const prod = state.products.find((p) => p.id === prodId);
  if (!prod) return ctx.answerCbQuery("প্যাকেজ পাওয়া যায়নি।", { show_alert: true });
  state.sessions[String(ctx.from.id)] = { step: "ord_uid", data: { productId: prod.id } };
  saveState(state);
  await ctx.editMessageText(
    `👍 ${prod.name}\n\nপ্লেয়ারের UID লিখুন।`,
    Markup.inlineKeyboard([kb.navRow(state, "menu_order", null)])
  );
});

bot.action("ord_back_server", async (ctx) => {
  const uidStr = String(ctx.from.id);
  const state = loadState();
  const sess = state.sessions[uidStr];
  if (!sess) return showMainMenu(ctx, state, getUser(state, ctx.from), true);
  const prod = state.products.find((p) => p.id === sess.data.productId);
  sess.step = "ord_server";
  saveState(state);
  await ctx.editMessageText(
    `🎮 প্লেয়ার: ${sess.data.playerName} (${sess.data.uid})\n\nসার্ভার বেছে নিন:`,
    kb.serverKeyboardForProduct(state, prod)
  );
});

bot.action(/select_server_(.+)/, async (ctx) => {
  const server = ctx.match[1];
  const uidStr = String(ctx.from.id);
  const state = loadState();
  const user = getUser(state, ctx.from);
  const sess = state.sessions[uidStr];
  if (!sess || sess.step !== "ord_server") {
    return ctx.answerCbQuery("সেশন শেষ, আবার শুরু করুন।", { show_alert: true });
  }

  const lockKey = getLockKey(server, sess.data.uid);
  if (state.likeLocks?.[lockKey]) {
    const resetInfo = getNextResetInfo();
    return ctx.answerCbQuery(
      `আজকের লাইক লিমিট শেষ! ${resetInfo.remainingText} পর রিফ্রেশ হবে।`,
      { show_alert: true }
    );
  }

  const prod = state.products.find((p) => p.id === sess.data.productId);
  const price = getProductPriceForUser(prod, user);
  if (user.balance < price) {
    return ctx.answerCbQuery(
      `ব্যালেন্স কম! লাগবে ${formatMoney(price)}, আছে ${formatMoney(user.balance)}`,
      { show_alert: true }
    );
  }

  sess.data.server = server;
  sess.data.price = price;
  sess.step = "ord_confirm";
  saveState(state);

  await ctx.editMessageText(
    formatOrderPreview({
      productName: prod.name,
      price,
      uid: sess.data.uid,
      server,
      playerName: sess.data.playerName,
      beforeLikes: sess.data.beforeLikes,
    }),
    { parse_mode: "Markdown", ...kb.orderConfirmKeyboard(state) }
  );
});

bot.action("confirm_order_now", async (ctx) => {
  const uidStr = String(ctx.from.id);
  const state = loadState();
  const user = getUser(state, ctx.from);
  const sess = state.sessions[uidStr];
  if (!sess || sess.step !== "ord_confirm") {
    return ctx.answerCbQuery("সেশন শেষ, আবার শুরু করুন।", { show_alert: true });
  }

  const prod = state.products.find((p) => p.id === sess.data.productId);
  const price = Number(sess.data.price);
  const server = sess.data.server;
  const uid = sess.data.uid;
  const lockKey = getLockKey(server, uid);

  if (state.likeLocks?.[lockKey]) {
    const resetInfo = getNextResetInfo();
    return ctx.editMessageText(
      `⏳ আজকের লাইক লিমিট শেষ\n\n🆔 UID: ${uid} (${server})\n🕒 পরবর্তী রিফ্রেশ: ${resetInfo.label}\n⏰ বাকি: প্রায় ${resetInfo.remainingText}`,
      Markup.inlineKeyboard([kb.navRow(state, "menu_order", null)])
    );
  }

  if (user.balance < price) {
    return ctx.answerCbQuery("ব্যালেন্স পর্যাপ্ত নয়।", { show_alert: true });
  }

  await typing(ctx);
  const orderId = `LIKE-${Date.now()}`;
  const extId = `RSL-${crypto.randomInt(100000, 999999)}`;

  user.balance = Number((user.balance - price).toFixed(2));
  user.totalOrders += 1;
  state.likeLocks[lockKey] = { status: "LOCKED", userId: user.id, orderId, at: Date.now() };

  const order = {
    id: orderId,
    userId: user.id,
    uid,
    server,
    playerName: sess.data.playerName || "প্লেয়ার",
    productId: prod.id,
    price,
    status: "PROCESSING",
    apiOrderId: extId,
    beforeLikes: sess.data.beforeLikes ?? "—",
    addedLikes: "—",
    afterLikes: "—",
    lockKey,
    createdAt: new Date().toISOString(),
  };

  state.orders[orderId] = order;
  delete state.sessions[uidStr];
  saveState(state);

  await ctx.editMessageText("⏳ আপনার লাইক অর্ডার প্রসেসিং হচ্ছে...");

  try {
    const apiRes = await api.placeLikeOrder({
      productApiId: prod.apiPackageId,
      uid,
      server,
      externalOrderId: extId,
    });
    const d = apiRes?.data || apiRes || {};
    order.status = "COMPLETED";
    order.apiOrderId = d.order_id || extId;
    order.beforeLikes = d.before_likes ?? order.beforeLikes;
    order.addedLikes = d.added_likes ?? "—";
    order.afterLikes = d.after_likes ?? "—";
    if (typeof d.added_likes === "number") user.totalLikes += d.added_likes;
    saveState(state);

    const report = formatOrderCompleteReport(order, d);
    await ctx.editMessageText(report, Markup.inlineKeyboard([kb.navRow(state, "main_menu", "menu_my_orders")]));
    await sendPublicGroup(bot, `📣 নতুন লাইক ডেলিভারি\n\n${report}`);
    await checkLowApiBalance(state);
  } catch (err) {
    user.balance = Number((user.balance + price).toFixed(2));
    user.totalOrders = Math.max(0, user.totalOrders - 1);
    delete state.likeLocks[lockKey];
    order.status = "REFUNDED";
    saveState(state);

    const reason = err?.response?.data?.message || "সার্ভার থেকে সঠিক উত্তর পাওয়া যায়নি";
    await ctx.editMessageText(
      `❌ লাইক অর্ডার সম্পন্ন হয়নি\n\nকারণ: ${reason}\n💰 ${formatMoney(price)} ব্যালেন্স অটো রিফান্ড করা হয়েছে।`,
      Markup.inlineKeyboard([kb.navRow(state, "menu_order", "menu_support")])
    );
    await sendPrivateGroup(
      bot,
      [
        "⚠️ লাইক অর্ডার সমস্যা (অটো রিফান্ড)",
        "",
        `👤 ইউজার: ${user.name} (${user.id})`,
        `🆔 UID: ${uid} (${server})`,
        `💳 রিফান্ড: ${formatMoney(price)}`,
        `📌 কারণ: ${reason}`,
      ].join("\n"),
      kb.orderAlertKeyboard(orderId)
    );
  }
});

// ---------------- ADMIN PANEL (WITH BACK / HOME / NEXT) ----------------
bot.action("admin_panel", async (ctx) => {
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  delete state.sessions[String(ctx.from.id)];
  saveState(state);
  const pendingCount = Object.values(state.deposits).filter((d) => d.status === "PENDING").length;
  await ctx.editMessageText(
    "🛠 ISRAFILXSHOP — অ্যাডমিন প্যানেল",
    kb.adminPanelKeyboard(state, pendingCount)
  );
});

bot.action("adm_pending_deposits", async (ctx) => {
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  const pending = Object.values(state.deposits).filter((d) => d.status === "PENDING").slice(-5);
  if (!pending.length) {
    return ctx.answerCbQuery("কোনো পেন্ডিং টাকা যোগের রিকোয়েস্ট নেই।", { show_alert: true });
  }
  for (const dep of pending) {
    const u = state.users[String(dep.userId)];
    await ctx.reply(
      [
        "💳 পেন্ডিং টাকা যোগ",
        "",
        `👤 ইউজার: ${u?.name || dep.userId} (${dep.userId})`,
        `📲 মেথড: ${dep.method}`,
        `📞 নম্বর: ${dep.senderNumber}`,
        `🧾 TxnID: ${dep.txnId}`,
        `💵 পরিমাণ: ${formatMoney(dep.amount)}`,
      ].join("\n"),
      kb.depositApprovalKeyboard(dep.id)
    );
  }
});

bot.action("adm_api_bal", async (ctx) => {
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  await typing(ctx);
  try {
    const profile = await api.getApiProfile();
    await ctx.editMessageText(
      formatApiBalanceMessage(profile),
      Markup.inlineKeyboard([kb.navRow(state, "admin_panel", "adm_products")])
    );
  } catch {
    await ctx.editMessageText(
      "🔌 API ব্যালেন্স\n\nবর্তমানে সার্ভার থেকে ব্যালেন্সের হিসাব পাওয়া যায়নি।",
      Markup.inlineKeyboard([kb.navRow(state, "admin_panel", null)])
    );
  }
});

bot.action("adm_groups", async (ctx) => {
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  await ctx.editMessageText(
    [
      "👥 গ্রুপ সেটিংস",
      "",
      `🌐 পাবলিক গ্রুপ ID: ${state.settings.publicGroupId || "সেট করা হয়নি"}`,
      `🔒 প্রাইভেট গ্রুপ ID: ${state.settings.privateGroupId || "সেট করা হয়নি"}`,
    ].join("\n"),
    Markup.inlineKeyboard([
      [
        Markup.button.callback("✏️ পাবলিক গ্রুপ", "set_grp_publicGroupId"),
        Markup.button.callback("✏️ প্রাইভেট গ্রুপ", "set_grp_privateGroupId"),
      ],
      [Markup.button.callback("📨 টেস্ট মেসেজ", "test_groups_now")],
      kb.navRow(state, "admin_panel", "adm_support"),
    ])
  );
});

bot.action("test_groups_now", async (ctx) => {
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  await sendPublicGroup(bot, "✅ ISRAFILXSHOP পাবলিক গ্রুপ সংযোগ সক্রিয়।");
  await sendPrivateGroup(bot, "🔒 ISRAFILXSHOP প্রাইভেট গ্রুপ সংযোগ সক্রিয়।");
  await ctx.answerCbQuery("✅ টেস্ট মেসেজ পাঠানো হয়েছে।");
});

bot.action(/set_grp_(.+)/, async (ctx) => {
  const field = ctx.match[1];
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  state.sessions[String(ctx.from.id)] = { step: "adm_set_grp", data: { field } };
  saveState(state);
  await ctx.editMessageText(
    "গ্রুপের ID লিখুন (যেমন: -1001234567890)।",
    Markup.inlineKeyboard([kb.navRow(state, "adm_groups", null)])
  );
});

bot.action("adm_support", async (ctx) => {
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  const s = state.settings;
  await ctx.editMessageText(
    [
      "🆘 সাপোর্ট সেটিংস",
      "",
      `👨‍💻 টেলিগ্রাম ইউজারনেম: ${s.supportUsername || "নেই"}`,
      `📱 হোয়াটসঅ্যাপ: ${s.whatsappNumber || "নেই"}`,
      `🆔 অ্যাডমিন ID: ${s.supportUserId || "নেই"}`,
    ].join("\n"),
    Markup.inlineKeyboard([
      [
        Markup.button.callback("✏️ টেলিগ্রাম", "set_sup_supportUsername"),
        Markup.button.callback("✏️ হোয়াটসঅ্যাপ", "set_sup_whatsappNumber"),
      ],
      kb.navRow(state, "admin_panel", "adm_buttons_0"),
    ])
  );
});

bot.action(/set_sup_(.+)/, async (ctx) => {
  const field = ctx.match[1];
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  state.sessions[String(ctx.from.id)] = { step: "adm_set_sup", data: { field } };
  saveState(state);
  await ctx.editMessageText(
    "নতুন তথ্যটি লিখুন।",
    Markup.inlineKeyboard([kb.navRow(state, "adm_support", null)])
  );
});

bot.action("adm_payments", async (ctx) => {
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  await ctx.editMessageText(
    [
      "💳 বিকাশ ও নগদ নম্বর",
      "",
      `বিকাশ: ${state.settings.bkashNumber}`,
      `নগদ: ${state.settings.nagadNumber}`,
    ].join("\n"),
    Markup.inlineKeyboard([
      [
        Markup.button.callback("✏️ বিকাশ", "set_pay_bkashNumber"),
        Markup.button.callback("✏️ নগদ", "set_pay_nagadNumber"),
      ],
      kb.navRow(state, "admin_panel", "adm_api_bal"),
    ])
  );
});

bot.action(/set_pay_(.+)/, async (ctx) => {
  const field = ctx.match[1];
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  state.sessions[String(ctx.from.id)] = { step: "adm_set_pay", data: { field } };
  saveState(state);
  await ctx.editMessageText(
    "নতুন নম্বরটি লিখুন।",
    Markup.inlineKeyboard([kb.navRow(state, "adm_payments", null)])
  );
});

bot.action("adm_products", async (ctx) => {
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  const rows = likeProductsOnly(state).map((p) => [
    Markup.button.callback(
      `${p.active ? "🟢" : "🔴"} ${p.name} • ${formatMoney(p.price)}`,
      `adm_prod_${p.id}`
    ),
  ]);
  rows.push([Markup.button.callback("➕ নতুন লাইক প্যাকেজ", "adm_prod_add")]);
  rows.push(kb.navRow(state, "admin_panel", "adm_payments"));
  await ctx.editMessageText("👍 লাইক প্যাকেজ ম্যানেজমেন্ট", Markup.inlineKeyboard(rows));
});

bot.action("adm_prod_add", async (ctx) => {
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  state.sessions[String(ctx.from.id)] = { step: "adm_add_prod_name", data: {} };
  saveState(state);
  await ctx.editMessageText(
    "নতুন লাইক প্যাকেজের নাম লিখুন (যেমন: ৪৪০ লাইক ২ দিন)।",
    Markup.inlineKeyboard([kb.navRow(state, "adm_products", null)])
  );
});

bot.action(/adm_prod_(.+)/, async (ctx) => {
  const id = ctx.match[1];
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  const p = state.products.find((x) => x.id === id);
  if (!p) return ctx.answerCbQuery("পাওয়া যায়নি।");
  await ctx.editMessageText(
    [
      `👍 ${p.name}`,
      "",
      `রিজন: ${(p.regions || ["ALL"]).join(", ")}`,
      `দাম: ${formatMoney(p.price)}`,
      `স্ট্যাটাস: ${p.active ? "চালু" : "বন্ধ"}`,
    ].join("\n"),
    Markup.inlineKeyboard([
      [
        Markup.button.callback(p.active ? "🔴 বন্ধ করুন" : "🟢 চালু করুন", `adm_ptoggle_${p.id}`),
        Markup.button.callback("✏️ দাম বদলান", `adm_pprice_${p.id}`),
      ],
      [Markup.button.callback("🗑 ডিলিট", `adm_pdel_${p.id}`)],
      kb.navRow(state, "adm_products", null),
    ])
  );
});

bot.action(/adm_ptoggle_(.+)/, async (ctx) => {
  const id = ctx.match[1];
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  const p = state.products.find((x) => x.id === id);
  if (p) {
    p.active = !p.active;
    saveState(state);
  }
  await ctx.answerCbQuery("✅ স্ট্যাটাস আপডেট হয়েছে।");
  await ctx.editMessageText(
    "✅ প্যাকেজের স্ট্যাটাস পরিবর্তন হয়েছে।",
    Markup.inlineKeyboard([kb.navRow(state, "adm_products", "admin_panel")])
  );
});

bot.action(/adm_pprice_(.+)/, async (ctx) => {
  const id = ctx.match[1];
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  state.sessions[String(ctx.from.id)] = { step: "adm_edit_pprice", data: { id } };
  saveState(state);
  await ctx.editMessageText(
    "নতুন দাম (সংখ্যায়) লিখুন।",
    Markup.inlineKeyboard([kb.navRow(state, `adm_prod_${id}`, null)])
  );
});

bot.action(/adm_pdel_(.+)/, async (ctx) => {
  const id = ctx.match[1];
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  state.products = state.products.filter((x) => x.id !== id);
  saveState(state);
  await ctx.answerCbQuery("✅ ডিলিট হয়েছে।");
  await ctx.editMessageText(
    "✅ প্যাকেজ ডিলিট হয়েছে।",
    Markup.inlineKeyboard([kb.navRow(state, "adm_products", "admin_panel")])
  );
});

bot.action(/toggle_reg_(.+)/, async (ctx) => {
  const reg = ctx.match[1];
  const uidStr = String(ctx.from.id);
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  const sess = state.sessions[uidStr];
  if (!sess || sess.step !== "adm_add_prod_regions") return;

  const set = new Set(sess.data.regions || []);
  if (reg === "ALL") {
    set.clear();
    set.add("ALL");
  } else {
    set.delete("ALL");
    if (set.has(reg)) set.delete(reg);
    else set.add(reg);
  }
  sess.data.regions = [...set];
  saveState(state);
  await ctx.editMessageText("🌍 কোন রিজনের জন্য?", kb.regionSelectKeyboard(sess.data.regions, state));
});

bot.action("save_prod_regions", async (ctx) => {
  const uidStr = String(ctx.from.id);
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  const sess = state.sessions[uidStr];
  if (!sess || sess.step !== "adm_add_prod_regions") return;
  if (!sess.data.regions?.length) sess.data.regions = ["ALL"];
  sess.step = "adm_add_prod_price";
  saveState(state);
  await ctx.editMessageText(
    `✅ রিজন সেট: ${sess.data.regions.join(", ")}\n\nদাম (সংখ্যায়) লিখুন।`,
    Markup.inlineKeyboard([kb.navRow(state, "adm_products", null)])
  );
});

bot.action(/adm_buttons_(\d+)/, async (ctx) => {
  const page = Number(ctx.match[1]);
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  await ctx.editMessageText(
    "✏️ যে বাটনের নাম পরিবর্তন করতে চান সেটি বেছে নিন:",
    kb.buttonCustomizeKeyboard(state, DEFAULT_BUTTON_LABELS, page)
  );
});

bot.action(/set_btn_(.+)/, async (ctx) => {
  const key = ctx.match[1];
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  state.sessions[String(ctx.from.id)] = { step: "adm_set_btn", data: { key } };
  saveState(state);
  await ctx.editMessageText(
    `✏️ বর্তমান নাম: ${getButtonLabel(state, key)}\n\nনতুন নাম লিখুন:`,
    Markup.inlineKeyboard([kb.navRow(state, "adm_buttons_0", null)])
  );
});

bot.action("reset_btn_all", async (ctx) => {
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  state.settings.buttonLabels = { ...DEFAULT_BUTTON_LABELS };
  saveState(state);
  await ctx.answerCbQuery("✅ সব বাটন ডিফল্টে ফিরে গেছে।");
  await ctx.editMessageText(
    "✅ সব বাটন ডিফল্টে রিসেট হয়েছে।",
    kb.buttonCustomizeKeyboard(state, DEFAULT_BUTTON_LABELS, 0)
  );
});

bot.action("adm_backup", async (ctx) => {
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  const buf = Buffer.from(JSON.stringify(state, null, 2), "utf8");
  await ctx.replyWithDocument({ source: buf, filename: `israfilxshop-backup-${Date.now()}.json` });
  await ctx.answerCbQuery("✅ ব্যাকআপ পাঠানো হয়েছে।");
});

bot.action(/adm_users_(\d+)/, async (ctx) => {
  const page = Number(ctx.match[1]);
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  const all = Object.values(state.users).reverse();
  const perPage = 8;
  const totalPages = Math.max(1, Math.ceil(all.length / perPage));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = all.slice(safePage * perPage, safePage * perPage + perPage);

  const rows = slice.map((u) => [
    Markup.button.callback(`${u.name} (${u.role}) • ${formatMoney(u.balance)}`, `adm_u_${u.id}`),
  ]);
  const prevCb = safePage > 0 ? `adm_users_${safePage - 1}` : "admin_panel";
  const nextCb = safePage < totalPages - 1 ? `adm_users_${safePage + 1}` : null;
  rows.push(kb.navRow(state, prevCb, nextCb));
  await ctx.editMessageText("👥 ইউজার ম্যানেজমেন্ট", Markup.inlineKeyboard(rows));
});

bot.action(/adm_u_(.+)/, async (ctx) => {
  const targetId = ctx.match[1];
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  const u = state.users[targetId];
  if (!u) return ctx.answerCbQuery("ইউজার পাওয়া যায়নি।");
  await ctx.editMessageText(
    [
      `👤 ${u.name} (${u.id})`,
      `🔗 ${u.username}`,
      `🎖 রোল: ${u.role}`,
      `🚫 ব্লক: ${u.blocked ? "হ্যাঁ" : "না"}`,
      `💰 ব্যালেন্স: ${formatMoney(u.balance)}`,
      `📦 অর্ডার: ${u.totalOrders || 0} | 👍 লাইক: ${u.totalLikes || 0}`,
      `🏷 রিসেলার ডিসকাউন্ট: ${u.resellerDiscountPct || 0}%`,
    ].join("\n"),
    Markup.inlineKeyboard([
      [
        Markup.button.callback("➕ ব্যালেন্স যোগ", `u_bal_add_${targetId}`),
        Markup.button.callback("➖ ব্যালেন্স মাইনাস", `u_bal_sub_${targetId}`),
      ],
      [
        Markup.button.callback("🏷 রিসেলার সেট", `u_res_${targetId}`),
        Markup.button.callback(u.blocked ? "✅ আনব্লক" : "🚫 ব্লক", `u_blk_${targetId}`),
      ],
      [
        Markup.button.callback("🛡 অ্যাডমিন টগল", `u_adm_${targetId}`),
        Markup.button.callback("✉️ টার্গেট মেসেজ", `u_msg_${targetId}`),
      ],
      [Markup.button.callback("🔓 ৫AM লক খুলুন", `u_unlock_${targetId}`)],
      kb.navRow(state, "adm_users_0", null),
    ])
  );
});

bot.action(/u_unlock_(.+)/, async (ctx) => {
  const targetId = Number(ctx.match[1]);
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  const cycle = getResetCycleKey();
  for (const key of Object.keys(state.likeLocks || {})) {
    if (key.startsWith(`${cycle}:`) && state.likeLocks[key]?.userId === targetId) {
      delete state.likeLocks[key];
    }
  }
  saveState(state);
  await ctx.answerCbQuery("✅ আজকের লক খোলা হয়েছে।");
});

bot.action(/u_blk_(.+)/, async (ctx) => {
  const targetId = ctx.match[1];
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  const u = state.users[targetId];
  u.blocked = !u.blocked;
  saveState(state);
  await ctx.answerCbQuery("✅ আপডেট হয়েছে।");
});

bot.action(/u_adm_(.+)/, async (ctx) => {
  const targetId = ctx.match[1];
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  const u = state.users[targetId];
  u.role = u.role === "admin" ? "user" : "admin";
  saveState(state);
  await ctx.answerCbQuery("✅ রোল আপডেট হয়েছে।");
});

bot.action(/u_bal_(add|sub)_(.+)/, async (ctx) => {
  const mode = ctx.match[1];
  const targetId = ctx.match[2];
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  state.sessions[String(ctx.from.id)] = { step: "adm_u_bal", data: { mode, targetId } };
  saveState(state);
  await ctx.editMessageText(
    mode === "add" ? "কত টাকা যোগ করবেন?" : "কত টাকা মাইনাস করবেন?",
    Markup.inlineKeyboard([kb.navRow(state, `adm_u_${targetId}`, null)])
  );
});

bot.action(/u_msg_(.+)/, async (ctx) => {
  const targetId = ctx.match[1];
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  state.sessions[String(ctx.from.id)] = { step: "adm_u_msg", data: { targetId } };
  saveState(state);
  await ctx.editMessageText(
    "মেসেজটি লিখুন।",
    Markup.inlineKeyboard([kb.navRow(state, `adm_u_${targetId}`, null)])
  );
});

bot.action(/u_res_(.+)/, async (ctx) => {
  const targetId = ctx.match[1];
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  state.sessions[String(ctx.from.id)] = {
    step: "adm_res_pct",
    data: { targetId, prodIndex: 0 },
  };
  saveState(state);
  await ctx.editMessageText(
    "🏷 কত পার্সেন্ট (%) রিসেলার ডিসকাউন্ট দেবেন? (যেমন: 15)",
    Markup.inlineKeyboard([kb.navRow(state, `adm_u_${targetId}`, null)])
  );
});

bot.action("adm_broadcast", async (ctx) => {
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  await ctx.editMessageText(
    "📢 ব্রডকাস্ট কোথায় পাঠাবেন?",
    Markup.inlineKeyboard([
      [Markup.button.callback("👤 শুধু ইউজার", "bc_users")],
      [Markup.button.callback("🌐 শুধু পাবলিক গ্রুপ", "bc_group")],
      [Markup.button.callback("✨ দুই জায়গায় একসাথে", "bc_both")],
      kb.navRow(state, "admin_panel", "adm_groups"),
    ])
  );
});

bot.action(/bc_(users|group|both)/, async (ctx) => {
  const target = ctx.match[1];
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;
  state.sessions[String(ctx.from.id)] = { step: "adm_bc_text", data: { target } };
  saveState(state);
  await ctx.editMessageText(
    "ঘোষণাটি লিখুন।",
    Markup.inlineKeyboard([kb.navRow(state, "adm_broadcast", null)])
  );
});

bot.action(/dep_(ok|no)_(.+)/, async (ctx) => {
  const action = ctx.match[1];
  const depId = ctx.match[2];
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;

  const dep = state.deposits[depId];
  if (!dep || dep.status !== "PENDING") {
    return ctx.answerCbQuery("এই রিকোয়েস্ট ইতিমধ্যে প্রসেস হয়েছে।", { show_alert: true });
  }

  const u = state.users[String(dep.userId)];
  if (action === "ok") {
    dep.status = "APPROVED";
    if (u) u.balance = Number((u.balance + dep.amount).toFixed(2));
    saveState(state);
    await ctx.editMessageText(
      `✅ টাকা যোগ কনফার্ম হয়েছে\n\n👤 ${u?.name || dep.userId}\n💵 ${formatMoney(dep.amount)}\n🧾 TxnID: ${dep.txnId}`
    );
    if (u) {
      await bot.telegram
        .sendMessage(u.id, `✅ আপনার ${formatMoney(dep.amount)} টাকা যোগ কনফার্ম হয়েছে।`)
        .catch(() => {});
    }
    await sendPrivateGroup(
      bot,
      `✅ টাকা যোগ সম্পন্ন\n\n👤 ${u?.name || dep.userId} (${dep.userId})\n📲 ${dep.method}\n💵 ${formatMoney(dep.amount)}\n🧾 TxnID: ${dep.txnId}`
    );
  } else {
    dep.status = "REJECTED";
    saveState(state);
    await ctx.editMessageText(`❌ টাকা যোগ রিজেক্ট করা হয়েছে\n\n🧾 TxnID: ${dep.txnId}`);
    if (u) {
      await bot.telegram
        .sendMessage(u.id, `❌ আপনার ${formatMoney(dep.amount)} টাকা যোগের রিকোয়েস্ট রিজেক্ট করা হয়েছে।`)
        .catch(() => {});
    }
    await sendPrivateGroup(bot, `❌ টাকা যোগ রিজেক্ট\n\n👤 ${dep.userId}\n🧾 TxnID: ${dep.txnId}`);
  }
});

bot.action(/ord_(ok|no)_(.+)/, async (ctx) => {
  const action = ctx.match[1];
  const ordId = ctx.match[2];
  const state = loadState();
  if (!ensureAdmin(ctx, state)) return;

  const ord = state.orders[ordId];
  if (!ord) return ctx.answerCbQuery("অর্ডার পাওয়া যায়নি।");
  const u = state.users[String(ord.userId)];

  if (action === "ok") {
    ord.status = "COMPLETED";
    saveState(state);
    await ctx.editMessageText(`✅ ম্যানুয়ালি কনফার্ম হয়েছে (${ord.uid} • ${ord.server})`);
    if (u) await bot.telegram.sendMessage(u.id, formatOrderCompleteReport(ord)).catch(() => {});
    await sendPublicGroup(bot, `📣 নতুন লাইক ডেলিভারি\n\n${formatOrderCompleteReport(ord)}`);
  } else {
    if (ord.status !== "REFUNDED" && u) {
      u.balance = Number((u.balance + ord.price).toFixed(2));
      ord.status = "REFUNDED";
      if (ord.lockKey) delete state.likeLocks[ord.lockKey];
      saveState(state);
    }
    await ctx.editMessageText(`❌ রিজেক্ট ও রিফান্ড সম্পন্ন (${ord.uid} • ${ord.server})`);
    if (u) {
      await bot.telegram
        .sendMessage(u.id, `❌ আপনার অর্ডার রিজেক্ট হয়েছে এবং ${formatMoney(ord.price)} রিফান্ড দেওয়া হয়েছে।`)
        .catch(() => {});
    }
  }
});

bot.on("text", async (ctx) => {
  await typing(ctx);
  const uidStr = String(ctx.from.id);
  const state = loadState();
  const user = getUser(state, ctx.from);
  if (user.blocked) return;

  const sess = state.sessions[uidStr];
  if (!sess) return showMainMenu(ctx, state, user, false);

  const text = ctx.message.text.trim();
  const cancelNav = Markup.inlineKeyboard([kb.navRow(state, "main_menu", null)]);

  if (sess.step === "dep_sender") {
    sess.data.senderNumber = text;
    sess.step = "dep_txn";
    saveState(state);
    return ctx.reply("🧾 Transaction ID লিখুন।", cancelNav);
  }
  if (sess.step === "dep_txn") {
    if (state.usedTxnIds.includes(text)) {
      delete state.sessions[uidStr];
      saveState(state);
      await sendPrivateGroup(bot, `⚠️ ডুপ্লিকেট TxnID চেষ্টা\n\n👤 ${user.name} (${user.id})\n🧾 ${text}`);
      return ctx.reply("⚠️ এই Transaction ID ইতিমধ্যে ব্যবহৃত হয়েছে।", cancelNav);
    }
    sess.data.txnId = text;
    sess.step = "dep_amount";
    saveState(state);
    return ctx.reply("💵 যে পরিমাণ টাকা পাঠিয়েছেন তা লিখুন।", cancelNav);
  }
  if (sess.step === "dep_amount") {
    const amount = Number(text);
    if (!amount || amount <= 0) return ctx.reply("সঠিক টাকার পরিমাণ লিখুন।", cancelNav);
    const depId = `DEP-${Date.now()}`;
    state.usedTxnIds.push(sess.data.txnId);
    state.deposits[depId] = {
      id: depId,
      userId: user.id,
      method: sess.data.method,
      senderNumber: sess.data.senderNumber,
      txnId: sess.data.txnId,
      amount,
      status: "PENDING",
      createdAt: new Date().toISOString(),
    };
    delete state.sessions[uidStr];
    saveState(state);

    await ctx.reply(
      "✅ আপনার টাকা যোগের রিকোয়েস্ট জমা হয়েছে। কনফার্ম হলে ব্যালেন্স যুক্ত হবে।",
      Markup.inlineKeyboard([kb.navRow(state, "main_menu", "menu_profile")])
    );
    await sendPrivateGroup(
      bot,
      [
        "💳 নতুন টাকা যোগের রিকোয়েস্ট",
        "",
        `👤 ইউজার: ${user.name} (${user.id})`,
        `📲 মেথড: ${sess.data.method}`,
        `📞 প্রেরক নম্বর: ${sess.data.senderNumber}`,
        `🧾 TxnID: ${sess.data.txnId}`,
        `💵 পরিমাণ: ${formatMoney(amount)}`,
      ].join("\n"),
      kb.depositApprovalKeyboard(depId)
    );
    return;
  }

  if (sess.step === "ord_uid") {
    const prod = state.products.find((p) => p.id === sess.data.productId);
    let playerName = "প্লেয়ার";
    let beforeLikes = "—";
    try {
      const info = await api.verifyUid(text);
      const d = info?.data || info || {};
      playerName = d.nickname || d.name || d.player_name || playerName;
      beforeLikes = d.likes ?? d.current_likes ?? beforeLikes;
    } catch {}

    sess.data.uid = text;
    sess.data.playerName = playerName;
    sess.data.beforeLikes = beforeLikes;
    sess.step = "ord_server";
    saveState(state);

    return ctx.reply(
      [
        "🎮 প্লেয়ার তথ্য পাওয়া গেছে",
        "",
        `👤 নাম: ${playerName}`,
        `🆔 UID: ${text}`,
        `👍 বর্তমান লাইক: ${beforeLikes}`,
        "",
        "নিচের সার্ভার বাটন থেকে রিজন বেছে নিন:",
      ].join("\n"),
      kb.serverKeyboardForProduct(state, prod)
    );
  }

  if (!isAdmin(state, ctx.from.id)) return;

  if (sess.step === "adm_set_grp") {
    state.settings[sess.data.field] = Number(text);
    delete state.sessions[uidStr];
    saveState(state);
    return ctx.reply("✅ গ্রুপ ID সফলভাবে সেভ হয়েছে।", Markup.inlineKeyboard([kb.navRow(state, "adm_groups", "admin_panel")]));
  }
  if (sess.step === "adm_set_sup") {
    state.settings[sess.data.field] =
      sess.data.field === "whatsappNumber" ? text.replace(/[^\d]/g, "") : text.replace(/^@/, "");
    delete state.sessions[uidStr];
    saveState(state);
    return ctx.reply("✅ সাপোর্ট তথ্য সফলভাবে আপডেট হয়েছে।", Markup.inlineKeyboard([kb.navRow(state, "adm_support", "admin_panel")]));
  }
  if (sess.step === "adm_set_pay") {
    state.settings[sess.data.field] = text;
    delete state.sessions[uidStr];
    saveState(state);
    return ctx.reply("✅ পেমেন্ট নম্বর সফলভাবে আপডেট হয়েছে।", Markup.inlineKeyboard([kb.navRow(state, "adm_payments", "admin_panel")]));
  }
  if (sess.step === "adm_set_btn") {
    state.settings.buttonLabels[sess.data.key] = text;
    delete state.sessions[uidStr];
    saveState(state);
    return ctx.reply(`✅ বাটনের নাম পরিবর্তন হয়েছে: ${text}`, Markup.inlineKeyboard([kb.navRow(state, "adm_buttons_0", "admin_panel")]));
  }
  if (sess.step === "adm_add_prod_name") {
    sess.data.name = text;
    sess.step = "adm_add_prod_api";
    saveState(state);
    return ctx.reply("API Package ID লিখুন (যেমন: FF-PLK-01D)।", Markup.inlineKeyboard([kb.navRow(state, "adm_products", null)]));
  }
  if (sess.step === "adm_add_prod_api") {
    sess.data.apiPackageId = text;
    sess.data.regions = ["ALL"];
    sess.step = "adm_add_prod_regions";
    saveState(state);
    return ctx.reply("🌍 কোন রিজনের জন্য?", kb.regionSelectKeyboard(["ALL"], state));
  }
  if (sess.step === "adm_add_prod_price") {
    const price = Number(text);
    state.products.push({
      id: `prod_${Date.now()}`,
      name: sess.data.name,
      apiPackageId: sess.data.apiPackageId,
      category: "profile-like",
      regions: sess.data.regions || ["ALL"],
      price: Number.isNaN(price) ? 0 : price,
      active: true,
    });
    delete state.sessions[uidStr];
    saveState(state);
    return ctx.reply("✅ নতুন লাইক প্যাকেজ সফলভাবে যুক্ত হয়েছে।", Markup.inlineKeyboard([kb.navRow(state, "adm_products", "admin_panel")]));
  }
  if (sess.step === "adm_edit_pprice") {
    const p = state.products.find((x) => x.id === sess.data.id);
    if (p) p.price = Number(text);
    delete state.sessions[uidStr];
    saveState(state);
    return ctx.reply("✅ দাম আপডেট হয়েছে।", Markup.inlineKeyboard([kb.navRow(state, "adm_products", "admin_panel")]));
  }
  if (sess.step === "adm_u_bal") {
    const u = state.users[sess.data.targetId];
    const amt = Number(text);
    if (u && !Number.isNaN(amt)) {
      u.balance =
        sess.data.mode === "add"
          ? Number((u.balance + amt).toFixed(2))
          : Math.max(0, Number((u.balance - amt).toFixed(2)));
      saveState(state);
      await bot.telegram
        .sendMessage(
          u.id,
          sess.data.mode === "add"
            ? `💰 আপনার অ্যাকাউন্টে ${formatMoney(amt)} যোগ করা হয়েছে।`
            : `💰 আপনার অ্যাকাউন্ট থেকে ${formatMoney(amt)} কেটে নেওয়া হয়েছে।`
        )
        .catch(() => {});
    }
    delete state.sessions[uidStr];
    return ctx.reply("✅ ব্যালেন্স আপডেট হয়েছে।", Markup.inlineKeyboard([kb.navRow(state, `adm_u_${sess.data.targetId}`, "admin_panel")]));
  }
  if (sess.step === "adm_u_msg") {
    await bot.telegram.sendMessage(sess.data.targetId, `✉️ ISRAFILXSHOP বার্তা\n\n${text}`).catch(() => {});
    delete state.sessions[uidStr];
    return ctx.reply("✅ মেসেজ পাঠানো হয়েছে।", Markup.inlineKeyboard([kb.navRow(state, `adm_u_${sess.data.targetId}`, "admin_panel")]));
  }
  if (sess.step === "adm_res_pct") {
    const pct = Number(text);
    const u = state.users[sess.data.targetId];
    if (u) {
      u.role = "reseller";
      u.resellerDiscountPct = Number.isNaN(pct) ? 0 : pct;
    }
    sess.data.prodIndex = 0;
    sess.step = "adm_res_prices";
    saveState(state);
    const first = state.products[0];
    if (!first) {
      delete state.sessions[uidStr];
      return ctx.reply("✅ রিসেলার সেট হয়েছে।", Markup.inlineKeyboard([kb.navRow(state, "admin_panel", null)]));
    }
    return ctx.reply(
      `📦 ১/${state.products.length}: ${first.name} (রেগুলার ${formatMoney(first.price)})\nকাস্টম দাম লিখুন বা "skip" লিখুন।`
    );
  }
  if (sess.step === "adm_res_prices") {
    const u = state.users[sess.data.targetId];
    const current = state.products[sess.data.prodIndex];
    if (u && current && text.toLowerCase() !== "skip") {
      const val = Number(text);
      if (!Number.isNaN(val)) u.resellerPrices[current.id] = val;
    }
    sess.data.prodIndex += 1;
    if (sess.data.prodIndex < state.products.length) {
      const next = state.products[sess.data.prodIndex];
      saveState(state);
      return ctx.reply(
        `📦 ${sess.data.prodIndex + 1}/${state.products.length}: ${next.name} (রেগুলার ${formatMoney(next.price)})\nদাম লিখুন বা "skip" লিখুন।`
      );
    }
    delete state.sessions[uidStr];
    saveState(state);
    return ctx.reply("✅ রিসেলার সেটআপ সম্পন্ন হয়েছে।", Markup.inlineKeyboard([kb.navRow(state, "admin_panel", null)]));
  }
  if (sess.step === "adm_bc_text") {
    const target = sess.data.target;
    delete state.sessions[uidStr];
    saveState(state);
    if (target === "users" || target === "both") {
      for (const u of Object.values(state.users)) {
        if (!u.blocked) {
          await bot.telegram.sendMessage(u.id, `📢 ISRAFILXSHOP ঘোষণা\n\n${text}`).catch(() => {});
        }
      }
    }
    if (target === "group" || target === "both") {
      await sendPublicGroup(bot, `📢 ISRAFILXSHOP ঘোষণা\n\n${text}`);
    }
    return ctx.reply("✅ ব্রডকাস্ট সম্পন্ন হয়েছে।", Markup.inlineKeyboard([kb.navRow(state, "admin_panel", "main_menu")]));
  }
});

const app = express();
app.use(express.json());
app.get("/health", (_req, res) => res.status(200).send("OK"));

app.post("/api/glory-webhook", async (req, res) => {
  const sig = req.headers["x-gdb-signature"];
  if (config.webhookSecret && sig) {
    const expected = crypto
      .createHmac("sha256", config.webhookSecret)
      .update(JSON.stringify(req.body))
      .digest("hex");
    if (sig !== expected) return res.status(401).send("Invalid signature");
  }

  const body = req.body || {};
  const apiOrderId = body.order_id || body.external_order_id;
  const status = String(body.status || "").toUpperCase();

  const state = loadState();
  const order = Object.values(state.orders).find(
    (o) => o.apiOrderId === apiOrderId || o.id === apiOrderId
  );

  if (order && status === "CANCELLED" && order.status !== "REFUNDED") {
    const u = state.users[String(order.userId)];
    if (u) {
      u.balance = Number((u.balance + order.price).toFixed(2));
      order.status = "REFUNDED";
      if (order.lockKey) delete state.likeLocks[order.lockKey];
      saveState(state);
      await bot.telegram
        .sendMessage(u.id, `♻️ আপনার লাইক অর্ডার বাতিল হয়েছে এবং ${formatMoney(order.price)} রিফান্ড দেওয়া হয়েছে।`)
        .catch(() => {});
      await sendPrivateGroup(
        bot,
        `♻️ অটো রিফান্ড (Webhook)\n\n👤 ${u.name} (${u.id})\n🆔 UID: ${order.uid} (${order.server})\n💳 ${formatMoney(order.price)}`
      );
    }
  }
  res.status(200).json({ ok: true });
});

app.listen(config.port, async () => {
  console.log(`ISRAFILXSHOP server running on ${config.port}`);
  await bot.launch();
  console.log("ISRAFILXSHOP bot launched");
});

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
