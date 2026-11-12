"use strict";

/**
 * Offline test for the TradeLocker reader's login handling.
 * No broker and no network: `fetch` is replaced with a fake TradeLocker.
 *
 *   node --test guardian/tradelocker-reauth.test.js
 */

const test = require("node:test");
const assert = require("node:assert");
const { makeTradeLockerReader } = require("./adapters/tradelocker");

const ACCT = { email: "e", password: "p", server: "S", accNum: 6, accountId: 1 };
const READING = { balance: 100, equity: 101.5, openPL: 1.5 };

// A fake broker whose token stops working after `expireAfterReads` good reads.
function fakeTradeLocker({ expireAfterReads = Infinity } = {}) {
  const tl = { logins: 0, stateCalls: 0, loginStatus: 200 };
  let live = null; // the token the fake broker accepts right now
  let readsOnToken = 0;
  const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

  global.fetch = async (url, opts = {}) => {
    if (url.endsWith("/auth/jwt/token")) {
      tl.logins++;
      if (tl.loginStatus !== 200) return reply(tl.loginStatus, {});
      live = `tok-${tl.logins}`;
      readsOnToken = 0;
      return reply(200, { accessToken: live, refreshToken: "r" });
    }
    if (url.endsWith("/state")) {
      tl.stateCalls++;
      const sent = String(opts.headers.Authorization || "").replace("Bearer ", "");
      if (sent !== live || readsOnToken >= expireAfterReads) {
        live = null;
        return reply(401, {});
      }
      readsOnToken++;
      return reply(200, { d: { accountDetailsData: [100, 101.5, 0, 1.5] } });
    }
    throw new Error(`unexpected url ${url}`);
  };
  return tl;
}

test("an expired token is replaced inside the same read, so no reading is missed", async () => {
  const tl = fakeTradeLocker({ expireAfterReads: 2 });
  const read = makeTradeLockerReader(ACCT);
  for (let i = 0; i < 7; i++) assert.deepStrictEqual(await read(), READING);
  assert.strictEqual(tl.logins, 4); // one token each for reads 1-2, 3-4, 5-6 and 7
});

test("a failed login is not tried twice in one read", async () => {
  const tl = fakeTradeLocker();
  tl.loginStatus = 401;
  const read = makeTradeLockerReader(ACCT);
  await assert.rejects(read(), /login failed \(401\)/);
  assert.strictEqual(tl.logins, 1);
});

test("if the fresh login fails too, that read fails and the next one recovers", async () => {
  const tl = fakeTradeLocker({ expireAfterReads: 1 });
  const read = makeTradeLockerReader(ACCT);
  assert.deepStrictEqual(await read(), READING); // read 1 uses up the token

  tl.loginStatus = 503; // broker login is down while the token expires
  await assert.rejects(read(), /login failed \(503\)/);

  tl.loginStatus = 200; // broker is back
  assert.deepStrictEqual(await read(), READING);
});
