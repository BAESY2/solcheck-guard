const GECKO_BASE = process.env.COINGECKO_API_KEY
  ? "https://pro-api.coingecko.com/api/v3/onchain"
  : "https://api.geckoterminal.com/api/v2";

const SOLANA_RPC = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function geckoHeaders() {
  const h = { Accept: "application/json", "User-Agent": "SolCheckGuard/1.0" };
  if (process.env.COINGECKO_API_KEY) {
    h["x-cg-pro-api-key"] = process.env.COINGECKO_API_KEY;
  }
  return h;
}

async function fetchJson(url, opts = {}, timeoutMs = 12000) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status} from ${url}: ${txt.slice(0, 140)}`);
  }
  return res.json();
}

async function solanaRpc(method, params) {
  const data = await fetchJson(
    SOLANA_RPC,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    },
    10000
  );
  if (data.error) throw new Error(`RPC ${method}: ${data.error.message || JSON.stringify(data.error)}`);
  return data.result;
}

export function isValidSolanaAddress(addr) {
  return typeof addr === "string" && BASE58_RE.test(addr.trim());
}

/**
 * Pure deterministic risk scoring engine (unit-tested with zero network calls).
 * Every point deduction maps directly to a verifiable on-chain or CoinGecko metric.
 */
export function computeSafetyScore({
  mintAuthorityActive,
  freezeAuthorityActive,
  topPoolLiquidityUsd,
  poolAgeHours,
  fdvToLiquidityRatio,
  sellVolumeSharePct,
  uniqueTradersRatio,
  top10HolderPct,
  anomalousTrades,
  gtScore,
}) {
  let score = 100;
  const flags = [];
  const positives = [];

  if (mintAuthorityActive === true) {
    score -= 32;
    flags.push({ severity: "CRITICAL", code: "MINT_ACTIVE", message: "Mint authority is still ACTIVE — issuer can mint unlimited tokens and dilute buyers." });
  } else if (mintAuthorityActive === false) {
    positives.push("Mint authority permanently revoked on-chain.");
  }

  if (freezeAuthorityActive === true) {
    score -= 26;
    flags.push({ severity: "HIGH", code: "FREEZE_ACTIVE", message: "Freeze authority is ACTIVE — issuer can freeze token accounts (honeypot risk)." });
  } else if (freezeAuthorityActive === false) {
    positives.push("Freeze authority permanently revoked on-chain.");
  }

  if (topPoolLiquidityUsd < 10_000) {
    score -= 28;
    flags.push({ severity: "CRITICAL", code: "ULTRA_THIN_LIQ", message: `Top pool liquidity is critically low ($${Math.round(topPoolLiquidityUsd).toLocaleString()}). Extreme slippage / rug risk.` });
  } else if (topPoolLiquidityUsd < 50_000) {
    score -= 14;
    flags.push({ severity: "MEDIUM", code: "LOW_LIQ", message: `Top pool liquidity is thin ($${Math.round(topPoolLiquidityUsd).toLocaleString()}). Use small trade sizes.` });
  } else if (topPoolLiquidityUsd >= 250_000) {
    positives.push(`Deep top-pool liquidity ($${Math.round(topPoolLiquidityUsd).toLocaleString()}).`);
  }

  if (poolAgeHours != null) {
    if (poolAgeHours < 6) {
      score -= 18;
      flags.push({ severity: "HIGH", code: "BRAND_NEW_POOL", message: `Primary pool is only ${poolAgeHours.toFixed(1)} hours old — peak rug-pull window.` });
    } else if (poolAgeHours < 48) {
      score -= 8;
      flags.push({ severity: "MEDIUM", code: "YOUNG_POOL", message: `Primary pool is ${poolAgeHours.toFixed(1)} hours old (< 2 days).` });
    } else if (poolAgeHours >= 24 * 30) {
      positives.push(`Seasoned pool age (${Math.floor(poolAgeHours / 24)} days live).`);
    }
  }

  if (fdvToLiquidityRatio != null && Number.isFinite(fdvToLiquidityRatio) && fdvToLiquidityRatio > 80) {
    score -= 10;
    flags.push({ severity: "MEDIUM", code: "HIGH_FDV_LIQ_RATIO", message: `FDV/Liquidity ratio is ${fdvToLiquidityRatio.toFixed(0)}x — thin exit depth relative to valuation.` });
  }

  if (sellVolumeSharePct != null) {
    if (sellVolumeSharePct >= 70) {
      score -= 14;
      flags.push({ severity: "HIGH", code: "HEAVY_SELL_PRESSURE", message: `Heavy recent sell pressure: ${sellVolumeSharePct.toFixed(1)}% of recent DEX trade volume is sells.` });
    } else if (sellVolumeSharePct >= 60) {
      score -= 6;
      flags.push({ severity: "LOW", code: "ELEVATED_SELLS", message: `Elevated recent sell share (${sellVolumeSharePct.toFixed(1)}% sells in recent pool trades).` });
    } else if (sellVolumeSharePct <= 48) {
      positives.push(`Healthy recent order flow (${(100 - sellVolumeSharePct).toFixed(1)}% buy volume share).`);
    }
  }

  if (uniqueTradersRatio != null && uniqueTradersRatio < 0.15) {
    score -= 10;
    flags.push({ severity: "MEDIUM", code: "WASH_TRADE_SIGNAL", message: `Low unique-wallet ratio (${(uniqueTradersRatio * 100).toFixed(1)}% unique traders vs trade count) — potential bot/wash volume.` });
  }

  if (top10HolderPct != null) {
    if (top10HolderPct >= 50) {
      score -= 16;
      flags.push({ severity: "HIGH", code: "WHALE_CONCENTRATION", message: `Top 10 token accounts hold ${top10HolderPct.toFixed(1)}% of total supply.` });
    } else if (top10HolderPct >= 30) {
      score -= 7;
      flags.push({ severity: "LOW", code: "MODERATE_CONCENTRATION", message: `Top 10 token accounts hold ${top10HolderPct.toFixed(1)}% of supply.` });
    } else {
      positives.push(`Well-distributed holder base (top 10 hold ${top10HolderPct.toFixed(1)}%).`);
    }
  }

  if (anomalousTrades > 5) {
    score -= 6;
    flags.push({ severity: "LOW", code: "ANOMALOUS_TRADES", message: `${anomalousTrades} anomalous trades flagged in recent pool feed.` });
  }

  if (gtScore != null && gtScore >= 75) {
    positives.push(`High CoinGecko GeckoTerminal trust score (${gtScore.toFixed(1)}/100).`);
  }

  score = Math.max(0, Math.min(100, Math.round(score)));

  let grade = "SAFE";
  let verdict = "No critical on-chain traps detected. Standard DEX slippage precautions still apply.";
  if (score < 40 || flags.some((f) => f.severity === "CRITICAL")) {
    grade = "DANGER";
    verdict = "DO NOT SWAP BLINDLY — critical authority or liquidity risk detected.";
  } else if (score < 70) {
    grade = "CAUTION";
    verdict = "Elevated risk flags found — verify pool depth and size down before swapping.";
  }

  return { score, grade, verdict, flags, positives };
}

export async function analyzeSolanaToken(mintRaw) {
  const mint = String(mintRaw || "").trim();
  if (!isValidSolanaAddress(mint)) {
    throw new Error("Invalid Solana token mint address (expected Base58, 32-44 chars).");
  }

  const headers = geckoHeaders();

  const [tokenRes, infoRes, poolsRes, rpcInfoRes, rpcHoldersRes] = await Promise.allSettled([
    fetchJson(`${GECKO_BASE}/networks/solana/tokens/${mint}`, { headers }),
    fetchJson(`${GECKO_BASE}/networks/solana/tokens/${mint}/info`, { headers }),
    fetchJson(`${GECKO_BASE}/networks/solana/tokens/${mint}/pools?page=1`, { headers }),
    solanaRpc("getAccountInfo", [mint, { encoding: "jsonParsed" }]),
    solanaRpc("getTokenLargestAccounts", [mint]),
  ]);

  if (tokenRes.status !== "fulfilled" || !tokenRes.value?.data) {
    throw new Error(`Token not indexed on CoinGecko/GeckoTerminal Solana (${mint}).`);
  }

  const tokAttr = tokenRes.value.data.attributes || {};
  const infoAttr = infoRes.status === "fulfilled" ? infoRes.value?.data?.attributes || {} : {};
  const pools = poolsRes.status === "fulfilled" ? poolsRes.value?.data || [] : [];

  const topPool = pools[0]?.attributes || null;
  const topPoolAddress = topPool?.address || null;

  // Fetch recent live trades on the primary pool
  let trades = [];
  if (topPoolAddress) {
    try {
      const tr = await fetchJson(`${GECKO_BASE}/networks/solana/pools/${topPoolAddress}/trades`, { headers });
      trades = tr?.data || [];
    } catch {
      trades = [];
    }
  }

  // On-chain SPL Mint & Freeze authority from Solana Mainnet RPC
  const rpcVal = rpcInfoRes.status === "fulfilled" ? rpcInfoRes.value?.value : null;
  const parsedMint = rpcVal?.data?.parsed?.info || null;
  const tokenProgram = rpcVal?.owner || null;
  const mintAuthority = parsedMint ? parsedMint.mintAuthority : undefined;
  const freezeAuthority = parsedMint ? parsedMint.freezeAuthority : undefined;
  const onchainSupplyRaw = parsedMint ? Number(parsedMint.supply) : null;
  const decimals = parsedMint?.decimals ?? tokAttr.decimals ?? 6;
  const totalSupplyUi = onchainSupplyRaw != null ? onchainSupplyRaw / Math.pow(10, decimals) : null;

  // Top-10 holder concentration (authoritative RPC when not rate-limited on mega-cap tokens)
  let top10HolderPct = null;
  let topHolders = [];
  if (rpcHoldersRes.status === "fulfilled" && Array.isArray(rpcHoldersRes.value?.value) && totalSupplyUi > 0) {
    topHolders = rpcHoldersRes.value.value.slice(0, 10).map((h) => ({
      address: h.address,
      amount: Number(h.uiAmountString || h.uiAmount || 0),
      pct: (Number(h.uiAmountString || h.uiAmount || 0) / totalSupplyUi) * 100,
    }));
    top10HolderPct = topHolders.reduce((acc, h) => acc + h.pct, 0);
  }

  // Recent order flow / sell pressure from last 300 real on-chain trades
  let buyVolUsd = 0;
  let sellVolUsd = 0;
  let buyCount = 0;
  let sellCount = 0;
  let largestSellUsd = 0;
  let anomalousTrades = 0;
  const uniqueWallets = new Set();

  for (const t of trades) {
    const a = t.attributes || {};
    const vol = Number(a.volume_in_usd || 0);
    if (a.tx_from_address) uniqueWallets.add(a.tx_from_address);
    if (a.is_anomalous) anomalousTrades++;
    if (a.kind === "buy") {
      buyVolUsd += vol;
      buyCount++;
    } else if (a.kind === "sell") {
      sellVolUsd += vol;
      sellCount++;
      if (vol > largestSellUsd) largestSellUsd = vol;
    }
  }

  const totalRecentVol = buyVolUsd + sellVolUsd;
  const sellVolumeSharePct = totalRecentVol > 0 ? (sellVolUsd / totalRecentVol) * 100 : null;
  const uniqueTradersRatio = trades.length > 0 ? uniqueWallets.size / trades.length : null;

  const topPoolLiquidityUsd = Number(topPool?.reserve_in_usd || tokAttr.total_reserve_in_usd || 0);
  const totalLiquidityUsd = pools.reduce((acc, p) => acc + Number(p.attributes?.reserve_in_usd || 0), 0) || topPoolLiquidityUsd;
  const fdvUsd = Number(tokAttr.fdv_usd || 0);
  const fdvToLiquidityRatio = topPoolLiquidityUsd > 0 && fdvUsd > 0 ? fdvUsd / topPoolLiquidityUsd : null;
  const poolAgeHours = topPool?.pool_created_at
    ? Math.max(0, (Date.now() - Date.parse(topPool.pool_created_at)) / 3_600_000)
    : null;

  const gtScore = infoAttr.gt_score != null ? Number(infoAttr.gt_score) : null;

  const risk = computeSafetyScore({
    mintAuthorityActive: mintAuthority === undefined ? null : mintAuthority !== null,
    freezeAuthorityActive: freezeAuthority === undefined ? null : freezeAuthority !== null,
    topPoolLiquidityUsd,
    poolAgeHours,
    fdvToLiquidityRatio,
    sellVolumeSharePct,
    uniqueTradersRatio,
    top10HolderPct,
    anomalousTrades,
    gtScore,
  });

  const plainEnglishSummary = buildPlainSummary({
    symbol: tokAttr.symbol || infoAttr.symbol || "TOKEN",
    name: tokAttr.name || infoAttr.name || mint.slice(0, 6),
    priceUsd: Number(tokAttr.price_usd || 0),
    topPoolLiquidityUsd,
    poolAgeHours,
    mintAuthority,
    freezeAuthority,
    sellVolumeSharePct,
    risk,
  });

  return {
    checkedAt: new Date().toISOString(),
    dataSource: process.env.COINGECKO_API_KEY ? "CoinGecko Onchain Pro API + Solana Mainnet RPC" : "CoinGecko GeckoTerminal Solana API + Solana Mainnet RPC",
    token: {
      address: mint,
      name: tokAttr.name || infoAttr.name || "Unknown",
      symbol: tokAttr.symbol || infoAttr.symbol || "???",
      imageUrl: infoAttr.image_url || tokAttr.image_url || null,
      decimals,
      priceUsd: Number(tokAttr.price_usd || 0),
      fdvUsd,
      marketCapUsd: tokAttr.market_cap_usd ? Number(tokAttr.market_cap_usd) : null,
      volume24hUsd: Number(tokAttr.volume_usd?.h24 || 0),
      coingeckoCoinId: infoAttr.coingecko_coin_id || tokAttr.coingecko_coin_id || null,
      gtScore,
      twitterHandle: infoAttr.twitter_handle || null,
      telegramHandle: infoAttr.telegram_handle || null,
      websites: infoAttr.websites || [],
    },
    onchainSecurity: {
      tokenProgram,
      isToken2022: tokenProgram === "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
      mintAuthority: mintAuthority ?? null,
      mintAuthorityActive: mintAuthority === undefined ? null : mintAuthority !== null,
      freezeAuthority: freezeAuthority ?? null,
      freezeAuthorityActive: freezeAuthority === undefined ? null : freezeAuthority !== null,
      totalSupplyUi,
      top10HolderPct,
      topHolders,
    },
    liquidity: {
      poolCount: pools.length,
      totalLiquidityUsd,
      topPoolAddress,
      topPoolName: topPool?.name || null,
      topPoolLiquidityUsd,
      topPoolCreatedAt: topPool?.pool_created_at || null,
      poolAgeHours,
      fdvToLiquidityRatio,
      priceChange1hPct: topPool?.price_change_percentage?.h1 != null ? Number(topPool.price_change_percentage.h1) : null,
      priceChange24hPct: topPool?.price_change_percentage?.h24 != null ? Number(topPool.price_change_percentage.h24) : null,
      topPools: pools.slice(0, 5).map((p) => ({
        name: p.attributes?.name,
        address: p.attributes?.address,
        dex: p.relationships?.dex?.data?.id || "solana-dex",
        liquidityUsd: Number(p.attributes?.reserve_in_usd || 0),
        volume24hUsd: Number(p.attributes?.volume_usd?.h24 || 0),
        createdAt: p.attributes?.pool_created_at || null,
      })),
    },
    orderFlow: {
      tradesSampled: trades.length,
      buyCount,
      sellCount,
      buyVolUsd,
      sellVolUsd,
      sellVolumeSharePct,
      uniqueWallets: uniqueWallets.size,
      uniqueTradersRatio,
      largestSellUsd,
      anomalousTrades,
    },
    risk,
    plainEnglishSummary,
    links: {
      geckoterminal: `https://www.geckoterminal.com/solana/tokens/${mint}`,
      solscan: `https://solscan.io/token/${mint}`,
      jupiterSwap: `https://jup.ag/swap/SOL-${mint}`,
      coingecko: infoAttr.coingecko_coin_id ? `https://www.coingecko.com/en/coins/${infoAttr.coingecko_coin_id}` : null,
    },
  };
}

function buildPlainSummary({ symbol, name, priceUsd, topPoolLiquidityUsd, poolAgeHours, mintAuthority, freezeAuthority, sellVolumeSharePct, risk }) {
  const ageStr =
    poolAgeHours == null
      ? "unknown pool age"
      : poolAgeHours < 48
        ? `${poolAgeHours.toFixed(1)}h-old pool`
        : `${Math.floor(poolAgeHours / 24)}d-old pool`;
  const authStr =
    mintAuthority === null && freezeAuthority === null
      ? "Mint & Freeze authorities revoked"
      : `Authority alert (${mintAuthority ? "Mint ACTIVE" : "Mint off"}, ${freezeAuthority ? "Freeze ACTIVE" : "Freeze off"})`;
  const flowStr =
    sellVolumeSharePct == null
      ? "recent trade flow unavailable"
      : `${sellVolumeSharePct.toFixed(0)}% sell / ${(100 - sellVolumeSharePct).toFixed(0)}% buy volume`;
  return `${name} ($${symbol}) scores ${risk.score}/100 [${risk.grade}]. Trading at $${priceUsd < 0.01 ? priceUsd.toPrecision(4) : priceUsd.toFixed(4)} with $${Math.round(topPoolLiquidityUsd).toLocaleString()} top-pool liquidity (${ageStr}). ${authStr}; recent DEX flow is ${flowStr}. ${risk.verdict}`;
}

export async function getTrendingSolanaTokens(limit = 12) {
  const headers = geckoHeaders();
  const res = await fetchJson(`${GECKO_BASE}/networks/solana/trending_pools?page=1&include=base_token`, { headers });
  const includedMap = new Map();
  for (const inc of res.included || []) {
    includedMap.set(inc.id, inc.attributes);
  }
  const seen = new Set();
  const out = [];
  for (const p of res.data || []) {
    const a = p.attributes || {};
    const baseId = p.relationships?.base_token?.data?.id || "";
    const mint = baseId.replace(/^solana_/, "");
    if (!mint || seen.has(mint) || mint === "So11111111111111111111111111111111111111112") continue;
    seen.add(mint);
    const tok = includedMap.get(baseId) || {};
    out.push({
      mint,
      name: tok.name || a.name?.split("/")?.[0]?.trim() || mint.slice(0, 6),
      symbol: tok.symbol || a.name?.split("/")?.[0]?.trim() || "???",
      imageUrl: tok.image_url || null,
      poolName: a.name,
      priceUsd: Number(a.base_token_price_usd || 0),
      liquidityUsd: Number(a.reserve_in_usd || 0),
      volume24hUsd: Number(a.volume_usd?.h24 || 0),
      change24hPct: Number(a.price_change_percentage?.h24 || 0),
      poolCreatedAt: a.pool_created_at || null,
    });
    if (out.length >= limit) break;
  }
  return out;
}

export async function getWalletSplTokens(walletAddress) {
  if (!isValidSolanaAddress(walletAddress)) {
    throw new Error("Invalid Solana wallet address.");
  }
  const res = await solanaRpc("getTokenAccountsByOwner", [
    walletAddress,
    { programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" },
    { encoding: "jsonParsed" },
  ]);
  const tokens = (res?.value || [])
    .map((acct) => {
      const info = acct.account?.data?.parsed?.info;
      return {
        mint: info?.mint,
        uiAmount: Number(info?.tokenAmount?.uiAmount || 0),
        decimals: info?.tokenAmount?.decimals ?? 0,
      };
    })
    .filter((t) => t.mint && t.uiAmount > 0)
    .sort((a, b) => b.uiAmount - a.uiAmount)
    .slice(0, 20);
  return { walletAddress, tokenCount: tokens.length, tokens };
}
