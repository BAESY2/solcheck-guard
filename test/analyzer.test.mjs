import assert from "node:assert/strict";
import test from "node:test";
import { analyzeSolanaToken, computeSafetyScore, isValidSolanaAddress } from "../lib/analyzer.mjs";
import { createServer } from "../server.mjs";

test("isValidSolanaAddress validates Base58 mint addresses", () => {
  assert.equal(isValidSolanaAddress("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"), true);
  assert.equal(isValidSolanaAddress("not-a-mint"), false);
  assert.equal(isValidSolanaAddress("0x1234567890abcdef"), false);
});

test("computeSafetyScore flags CRITICAL mint/freeze rug traps accurately", () => {
  const res = computeSafetyScore({
    mintAuthorityActive: true,
    freezeAuthorityActive: true,
    topPoolLiquidityUsd: 4500,
    poolAgeHours: 1.5,
    fdvToLiquidityRatio: 250,
    sellVolumeSharePct: 82,
    uniqueTradersRatio: 0.08,
    top10HolderPct: 68,
    anomalousTrades: 9,
    gtScore: 18,
  });
  assert.equal(res.grade, "DANGER");
  assert.ok(res.score <= 20, `expected score <= 20, got ${res.score}`);
  assert.ok(res.flags.some((f) => f.code === "MINT_ACTIVE"));
  assert.ok(res.flags.some((f) => f.code === "FREEZE_ACTIVE"));
  assert.ok(res.flags.some((f) => f.code === "ULTRA_THIN_LIQ"));
  assert.ok(res.flags.some((f) => f.code === "HEAVY_SELL_PRESSURE"));
});

test("computeSafetyScore awards SAFE grade to deep seasoned revoked tokens", () => {
  const res = computeSafetyScore({
    mintAuthorityActive: false,
    freezeAuthorityActive: false,
    topPoolLiquidityUsd: 1_400_000,
    poolAgeHours: 24 * 365,
    fdvToLiquidityRatio: 20,
    sellVolumeSharePct: 45,
    uniqueTradersRatio: 0.65,
    top10HolderPct: 18,
    anomalousTrades: 0,
    gtScore: 90,
  });
  assert.equal(res.grade, "SAFE");
  assert.equal(res.score, 100);
  assert.equal(res.flags.length, 0);
  assert.ok(res.positives.length >= 4);
});

test("live end-to-end analyzeSolanaToken fetches real CoinGecko + Solana Mainnet RPC data for JUP", async () => {
  const report = await analyzeSolanaToken("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
  assert.equal(report.token.symbol, "JUP");
  assert.ok(report.token.priceUsd > 0, "expected live USD price > 0");
  assert.ok(report.liquidity.topPoolLiquidityUsd > 100_000, "expected deep live JUP liquidity");
  assert.equal(report.onchainSecurity.mintAuthorityActive, false, "JUP mint authority should be revoked");
  assert.equal(report.onchainSecurity.freezeAuthorityActive, false, "JUP freeze authority should be revoked");
  assert.ok(report.orderFlow.tradesSampled > 0, "expected live recent DEX trades");
  assert.ok(report.plainEnglishSummary.includes("JUP"));
});

test("HTTP server serves /api/check, /api/actions/check (Solana Blink), /actions.json and Web UI", async () => {
  const srv = createServer();
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const port = srv.address().port;
  try {
    const manifest = await fetch(`http://127.0.0.1:${port}/actions.json`).then((r) => r.json());
    assert.ok(Array.isArray(manifest.rules));

    const blinkRes = await fetch(`http://127.0.0.1:${port}/api/actions/check?mint=JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN`);
    assert.equal(blinkRes.status, 200);
    assert.equal(blinkRes.headers.get("x-action-version"), "2.1.3");
    const blink = await blinkRes.json();
    assert.equal(blink.type, "action");
    assert.ok(blink.title.includes("JUP"));

    const html = await fetch(`http://127.0.0.1:${port}/`).then((r) => r.text());
    assert.ok(html.includes("SolCheck Guard"));
  } finally {
    srv.close();
  }
});
