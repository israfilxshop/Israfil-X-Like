const config = require("./config");
const { loadState } = require("./db");

async function sendPublicGroup(bot, text, extra = {}) {
  const state = loadState();
  const groupId = state.settings?.publicGroupId || config.publicGroupId;
  if (!groupId) return;
  try {
    await bot.telegram.sendMessage(groupId, text, extra);
  } catch (err) {
    console.error("Public group notify error:", err.message);
  }
}

async function sendPrivateGroup(bot, text, extra = {}) {
  const state = loadState();
  const groupId = state.settings?.privateGroupId || config.privateGroupId;
  const targets = new Set(config.ownerIds);
  if (state.settings?.supportUserId) targets.add(Number(state.settings.supportUserId));

  if (groupId) {
    try {
      await bot.telegram.sendMessage(groupId, text, extra);
      return;
    } catch (err) {
      console.error("Private group notify error:", err.message);
    }
  }

  for (const adminId of targets) {
    await bot.telegram.sendMessage(adminId, text, extra).catch(() => {});
  }
}

module.exports = { sendPublicGroup, sendPrivateGroup };
