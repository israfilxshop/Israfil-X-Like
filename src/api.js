const axios = require("axios");
const config = require("./config");

const client = axios.create({
  baseURL: config.apiBaseUrl,
  timeout: 25000,
  headers: {
    "X-API-Key": config.apiKey,
    Authorization: `Bearer ${config.apiKey}`,
    "Content-Type": "application/json",
  },
});

async function getApiProfile() {
  const res = await client.get("/profile");
  return res.data;
}

async function verifyUid(uid) {
  const res = await client.post("/verify-uid", { uid: String(uid) });
  return res.data;
}

async function placeLikeOrder({ productApiId, uid, server, externalOrderId }) {
  const res = await client.post("/orders", {
    product_id: productApiId,
    uid: String(uid),
    server,
    external_order_id: externalOrderId,
  });
  return res.data;
}

module.exports = { getApiProfile, verifyUid, placeLikeOrder };
