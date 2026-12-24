const { Markup } = require("telegraf");
const { getButtonLabel } = require("./db");

const ALL_SERVERS = ["BD", "IND", "SG", "BR", "MENA", "NA"];
const ALL_REGIONS = ["ALL", "BD", "IND", "SG", "BR", "MENA", "NA"];

function navRow(state, backCallback = "main_menu", nextCallback = null) {
  const row = [
    Markup.button.callback(getButtonLabel(state, "nav_back"), backCallback),
    Markup.button.callback(getButtonLabel(state, "nav_home"), "main_menu"),
  ];
  if (nextCallback) {
    row.push(Markup.button.callback(getButtonLabel(state, "nav_next"), nextCallback));
  }
  return row;
}

function mainMenu(state, isAdminUser) {
  const rows = [
    [
      Markup.button.callback(getButtonLabel(state, "menu_order"), "menu_order"),
      Markup.button.callback(getButtonLabel(state, "menu_deposit"), "menu_deposit"),
    ],
    [
      Markup.button.callback(getButtonLabel(state, "menu_profile"), "menu_profile"),
      Markup.button.callback(getButtonLabel(state, "menu_my_orders"), "menu_my_orders"),
    ],
    [Markup.button.callback(getButtonLabel(state, "menu_support"), "menu_support")],
  ];
  if (isAdminUser) {
    rows.push([Markup.button.callback(getButtonLabel(state, "admin_panel"), "admin_panel")]);
  }
  return Markup.inlineKeyboard(rows);
}

function productsKeyboard(state, products, user, getPriceFn, page = 0) {
  const active = products.filter((p) => p.active);
  const perPage = 6;
  const totalPages = Math.max(1, Math.ceil(active.length / perPage));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = active.slice(safePage * perPage, safePage * perPage + perPage);

  const rows = slice.map((p) => [
    Markup.button.callback(`${p.name} • ৳${getPriceFn(p, user)}`, `select_prod_${p.id}`),
  ]);

  const prevCb = safePage > 0 ? `prod_page_${safePage - 1}` : "main_menu";
  const nextCb = safePage < totalPages - 1 ? `prod_page_${safePage + 1}` : null;
  rows.push(navRow(state, prevCb, nextCb));
  return Markup.inlineKeyboard(rows);
}

function serverKeyboardForProduct(state, product) {
  const allowed =
    !product?.regions || product.regions.includes("ALL") ? ALL_SERVERS : product.regions;
  const rows = [];
  for (let i = 0; i < allowed.length; i += 3) {
    rows.push(
      allowed
        .slice(i, i + 3)
        .map((code) =>
          Markup.button.callback(getButtonLabel(state, `server_${code}`), `select_server_${code}`)
        )
    );
  }
  rows.push(navRow(state, "menu_order", null));
  return Markup.inlineKeyboard(rows);
}

function orderConfirmKeyboard(state) {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback("✅ অর্ডার দিন", "confirm_order_now"),
      Markup.button.callback("❌ বাতিল", "main_menu"),
    ],
    navRow(state, "ord_back_server", null),
  ]);
}

function regionSelectKeyboard(selected = [], state = null) {
  const rows = ALL_REGIONS.map((r) => {
    const active = selected.includes(r);
    return [Markup.button.callback(`${active ? "✅" : "⬜"} ${r}`, `toggle_reg_${r}`)];
  });
  rows.push([
    Markup.button.callback(
      state ? getButtonLabel(state, "nav_next") : "➡️ নেক্সট",
      "save_prod_regions"
    ),
  ]);
  rows.push(navRow(state || { settings: {} }, "adm_products", "save_prod_regions"));
  return Markup.inlineKeyboard(rows);
}

function adminPanelKeyboard(state, pendingDepositsCount = 0) {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback(getButtonLabel(state, "adm_users"), "adm_users_0"),
      Markup.button.callback(getButtonLabel(state, "adm_products"), "adm_products"),
    ],
    [
      Markup.button.callback(getButtonLabel(state, "adm_payments"), "adm_payments"),
      Markup.button.callback(getButtonLabel(state, "adm_api_bal"), "adm_api_bal"),
    ],
    [
      Markup.button.callback(getButtonLabel(state, "adm_broadcast"), "adm_broadcast"),
      Markup.button.callback(getButtonLabel(state, "adm_groups"), "adm_groups"),
    ],
    [
      Markup.button.callback(getButtonLabel(state, "adm_support"), "adm_support"),
      Markup.button.callback(getButtonLabel(state, "adm_buttons"), "adm_buttons_0"),
    ],
    [
      Markup.button.callback(
        `⏳ পেন্ডিং টাকা (${pendingDepositsCount})`,
        "adm_pending_deposits"
      ),
      Markup.button.callback(getButtonLabel(state, "adm_backup"), "adm_backup"),
    ],
    navRow(state, "main_menu", "adm_users_0"),
  ]);
}

function buttonCustomizeKeyboard(state, defaultLabels, page = 0) {
  const keys = Object.keys(defaultLabels);
  const perPage = 8;
  const totalPages = Math.max(1, Math.ceil(keys.length / perPage));
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = keys.slice(safePage * perPage, safePage * perPage + perPage);

  const rows = slice.map((key) => [
    Markup.button.callback(getButtonLabel(state, key), `set_btn_${key}`),
  ]);
  rows.push([Markup.button.callback("♻️ সব ডিফল্টে রিসেট", "reset_btn_all")]);
  const prevCb = safePage > 0 ? `adm_buttons_${safePage - 1}` : "admin_panel";
  const nextCb = safePage < totalPages - 1 ? `adm_buttons_${safePage + 1}` : null;
  rows.push(navRow(state, prevCb, nextCb));
  return Markup.inlineKeyboard(rows);
}

function depositApprovalKeyboard(depositId) {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback("✅ কনফার্ম", `dep_ok_${depositId}`),
      Markup.button.callback("❌ রিজেক্ট", `dep_no_${depositId}`),
    ],
  ]);
}

function orderAlertKeyboard(orderId) {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback("✅ ম্যানুয়াল কনফার্ম", `ord_ok_${orderId}`),
      Markup.button.callback("❌ রিজেক্ট ও রিফান্ড", `ord_no_${orderId}`),
    ],
  ]);
}

module.exports = {
  navRow,
  mainMenu,
  productsKeyboard,
  serverKeyboardForProduct,
  orderConfirmKeyboard,
  regionSelectKeyboard,
  adminPanelKeyboard,
  buttonCustomizeKeyboard,
  depositApprovalKeyboard,
  orderAlertKeyboard,
};
