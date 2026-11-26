"use strict";

/**
 * Offline test: the Guardian stays quiet for an EMPTY account, says a breach once, and reads secrets from .env.
 *   node --test guardian/quiet.test.js
 */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { tickAccount, withSecrets, loadEnv } = require("./guardian");

const POLICY = {
  firm: "Test", accountSize: 125, minAccountBalance: 60, maxDailyLoss: 40, dailyProfitLockAt: 999999,
  normalWithdrawalBuffer: 999999, maxContracts: 999999, maxOpenPositions: 999999, maxTradesPerDay: 999999,
  flattenBeforeHourET: 24, noHoldPastHourET: 24, newsLockoutMinutesBefore: 0, newsLockoutMinutesAfter: 0,
};
const reader = (equity) => async () => ({ balance: equity, equity, openPL: 0, openPositions: 0, contracts: 0, tradesToday: 0 });
const sent = [];
global.fetch = async (_url, opts) => { sent.push(JSON.parse(opts.body).text); return { json: async () => ({ ok: true }) }; };
const acct = { label: "A", resetHourET: 17, policy: POLICY, telegram: { token: "t", chatId: "c" } };
const at = (min) => new Date(Date.UTC(2026, 10, 26, 15, min)); // 10:xx ET, one session

test("an account that starts the day empty sends nothing, all day", async () => {
  sent.length = 0;
  const state = {};
  for (let m = 0; m < 60; m += 5) await tickAccount(acct, reader(12), state, at(m));
  assert.strictEqual(sent.length, 0);
});

test("a real breach during the day is said once, not every 15 minutes", async () => {
  sent.length = 0;
  const state = {};
  await tickAccount(acct, reader(120), state, at(0));
  for (let m = 5; m < 60; m += 5) await tickAccount(acct, reader(50), state, at(m));
  assert.strictEqual(sent.length, 1);
  assert.match(sent[0], /OXY Account Guardian/);
});

test("secrets come from .env, and a value in config still wins", () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "g-")), ".env");
  fs.writeFileSync(f, "GUARDIAN_TL_PASSWORD=from-env\nGUARDIAN_TG_TOKEN='tok'\n");
  const env = loadEnv(f);
  const a = withSecrets({ tradelocker: { email: "e" }, telegram: { chatId: "c" } }, env);
  assert.strictEqual(a.tradelocker.password, "from-env");
  assert.strictEqual(a.telegram.token, "tok");
  assert.strictEqual(withSecrets({ tradelocker: { password: "cfg" } }, env).tradelocker.password, "cfg");
});
