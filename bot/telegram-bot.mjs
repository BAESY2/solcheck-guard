import { analyzeSolanaToken, getTrendingSolanaTokens, isValidSolanaAddress } from "../lib/analyzer.mjs";

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
if (!BOT_TOKEN) {
  console.error("Missing TELEGRAM_BOT_TOKEN env var. Get one from @BotFather and run:");
  console.error("  $env:TELEGRAM_BOT_TOKEN='123456:ABC...'; npm run bot");
  process.exit(1);
}

const API = `https://api.telegram.org/bot${BOT_TOKEN}`;

async function tg(method, body) {
  const res = await fetch(`${API}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json();
}

function fmtUsd(n) {
  if (n == null || !Number.isFinite(n)) return "N/A";
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

function formatTelegramReport(d) {
  const icon = d.risk.grade === "SAFE" ? "🟢" : d.risk.grade === "CAUTION" ? "🟡" : "🔴";
  const ma = d.onchainSecurity.mintAuthorityActive ? "ACTIVE ⚠️" : "Revoked ✅";
  const fa = d.onchainSecurity.freezeAuthorityActive ? "ACTIVE ⚠️" : "Revoked ✅";
  const age =
    d.liquidity.poolAgeHours == null
      ? "N/A"
      : d.liquidity.poolAgeHours < 48
        ? `${d.liquidity.poolAgeHours.toFixed(1)}h`
        : `${Math.floor(d.liquidity.poolAgeHours / 24)}d`;
  const sellPct = d.orderFlow.sellVolumeSharePct != null ? `${d.orderFlow.sellVolumeSharePct.toFixed(1)}% sells` : "N/A";

  const lines = [
    `${icon} *SolCheck Guard — ${d.token.name} ($${d.token.symbol})*`,
    `Safety Score: *${d.risk.score}/100 [${d.risk.grade}]*`,
    ``,
    `• Price: \`$${d.token.priceUsd < 0.01 ? d.token.priceUsd.toPrecision(4) : d.token.priceUsd.toFixed(4)}\` | FDV: \`${fmtUsd(d.token.fdvUsd)}\``,
    `• Top Pool Liquidity: \`${fmtUsd(d.liquidity.topPoolLiquidityUsd)}\` (Age: \`${age}\`)`,
    `• Mint Auth: ${ma} | Freeze Auth: ${fa}`,
    `• Recent DEX Flow (${d.orderFlow.tradesSampled} trades): \`${sellPct}\` | Unique wallets: \`${d.orderFlow.uniqueWallets}\``,
  ];

  if (d.risk.flags.length > 0) {
    lines.push(``, `*Risk Flags:*`);
    for (const f of d.risk.flags.slice(0, 4)) {
      lines.push(`- [${f.severity}] ${f.message}`);
    }
  } else {
    lines.push(``, `✅ No critical authority or liquidity flags detected.`);
  }

  lines.push(
    ``,
    `[GeckoTerminal](${d.links.geckoterminal}) · [Solscan](${d.links.solscan}) · [Swap on Jupiter](${d.links.jupiterSwap})`
  );
  return lines.join("\n");
}

async function handleMessage(msg) {
  const chatId = msg.chat?.id;
  const text = (msg.text || "").trim();
  if (!chatId || !text) return;

  if (text === "/start" || text === "/help") {
    await tg("sendMessage", {
      chat_id: chatId,
      parse_mode: "Markdown",
      text: [
        `🛡️ *SolCheck Guard — Pre-Swap Solana Token Safety Bot*`,
        `Powered by live CoinGecko Onchain API + Solana Mainnet RPC.`,
        ``,
        `• Paste *any Solana token mint address* for an instant safety check.`,
        `• \`/trending\` — live trending long-tail Solana pools.`,
        `• \`/check <mint>\` — full risk score, liquidity, authorities & sell pressure.`,
      ].join("\n"),
    });
    return;
  }

  if (text.startsWith("/trending")) {
    const list = await getTrendingSolanaTokens(8);
    const body = list
      .map((t, i) => `${i + 1}. *$${t.symbol}* (${t.poolName}) — Liq ${fmtUsd(t.liquidityUsd)} | 24h ${t.change24hPct >= 0 ? "+" : ""}${t.change24hPct.toFixed(1)}%\n\`${t.mint}\``)
      .join("\n\n");
    await tg("sendMessage", { chat_id: chatId, parse_mode: "Markdown", text: `🔥 *Trending Solana Pools*\n\n${body}\n\nTap any mint address to copy & paste it here for a Pre-Swap Safety Check.` });
    return;
  }

  const candidate = text.startsWith("/check") ? text.replace(/^\/check\s*/i, "").trim() : text;
  if (isValidSolanaAddress(candidate)) {
    await tg("sendChatAction", { chat_id: chatId, action: "typing" });
    try {
      const report = await analyzeSolanaToken(candidate);
      await tg("sendMessage", { chat_id: chatId, parse_mode: "Markdown", disable_web_page_preview: true, text: formatTelegramReport(report) });
    } catch (e) {
      await tg("sendMessage", { chat_id: chatId, text: `Could not analyze ${candidate}: ${e.message}` });
    }
  }
}

let offset = 0;
console.log("SolCheck Guard Telegram Bot started (long-polling)...");
while (true) {
  try {
    const res = await fetch(`${API}/getUpdates?timeout=25&offset=${offset}`, { signal: AbortSignal.timeout(35_000) }).then((r) => r.json());
    for (const u of res.result || []) {
      offset = u.update_id + 1;
      if (u.message) await handleMessage(u.message);
    }
  } catch (err) {
    console.error("Poll error:", err.message);
    await new Promise((r) => setTimeout(r, 3000));
  }
}
