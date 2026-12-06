import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeSolanaToken, getTrendingSolanaTokens, getWalletSplTokens } from "./lib/analyzer.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = Number(process.env.PORT || 3080);

// In-memory 45s cache so repeated checks / Blink previews stay fast and respect CoinGecko rate limits
const cache = new Map();
function getCached(key, ttlMs = 45_000) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < ttlMs) return hit.val;
  return null;
}
function setCached(key, val) {
  cache.set(key, { ts: Date.now(), val });
  if (cache.size > 300) cache.delete(cache.keys().next().value);
}

const ACTION_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Content-Encoding, Accept-Encoding",
  "X-Action-Version": "2.1.3",
  "X-Blockchain-Ids": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
};

function sendJson(res, status, obj, extraHeaders = {}) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...ACTION_CORS, ...extraHeaders });
  res.end(JSON.stringify(obj));
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    if (req.method === "OPTIONS") {
      res.writeHead(204, ACTION_CORS);
      res.end();
      return;
    }

    try {
      // 1. Solana Actions Discovery manifest (/actions.json)
      if (url.pathname === "/actions.json") {
        return sendJson(res, 200, {
          rules: [
            { pathPattern: "/api/actions/*", apiPath: "/api/actions/*" },
            { pathPattern: "/check/*", apiPath: "/api/actions/check?mint=*" },
          ],
        });
      }

      // 2. Live Pre-Swap Token Safety API (/api/check?mint=...)
      if (url.pathname === "/api/check") {
        const mint = (url.searchParams.get("mint") || "").trim();
        if (!mint) return sendJson(res, 400, { error: "Missing ?mint=<SolanaMintAddress>" });
        const ck = `check:${mint}`;
        let report = getCached(ck);
        if (!report) {
          report = await analyzeSolanaToken(mint);
          setCached(ck, report);
        }
        return sendJson(res, 200, report);
      }

      // 3. Live CoinGecko/GeckoTerminal Trending Solana Pools (/api/trending)
      if (url.pathname === "/api/trending") {
        const ck = "trending:solana";
        let items = getCached(ck, 60_000);
        if (!items) {
          items = await getTrendingSolanaTokens(12);
          setCached(ck, items);
        }
        return sendJson(res, 200, { updatedAt: new Date().toISOString(), count: items.length, tokens: items });
      }

      // 4. Connected Wallet SPL Holdings Lookup (/api/wallet?address=...)
      if (url.pathname === "/api/wallet") {
        const address = (url.searchParams.get("address") || "").trim();
        if (!address) return sendJson(res, 400, { error: "Missing ?address=<SolanaWallet>" });
        const data = await getWalletSplTokens(address);
        return sendJson(res, 200, data);
      }

      // 5. Solana Action / Blink Endpoint (/api/actions/check?mint=...)
      if (url.pathname === "/api/actions/check") {
        const mint = (url.searchParams.get("mint") || "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN").trim();
        const ck = `check:${mint}`;
        let report = getCached(ck);
        if (!report) {
          report = await analyzeSolanaToken(mint);
          setCached(ck, report);
        }
        const hostBase = `${url.protocol}//${url.host}`;
        return sendJson(res, 200, {
          type: "action",
          icon: report.token.imageUrl || "https://coin-images.coingecko.com/coins/images/4128/large/solana.png",
          title: `SolCheck Guard: $${report.token.symbol} — ${report.risk.score}/100 (${report.risk.grade})`,
          description: report.plainEnglishSummary,
          label: `Score ${report.risk.score}/100 (${report.risk.grade})`,
          links: {
            actions: [
              {
                label: "Check Another Solana Mint",
                href: `${hostBase}/api/actions/check?mint={mint}`,
                parameters: [{ name: "mint", label: "Paste Solana Token Mint Address", required: true }],
              },
            ],
          },
        });
      }

      // 6. Health check
      if (url.pathname === "/api/health") {
        return sendJson(res, 200, { ok: true, service: "solcheck-guard", time: new Date().toISOString() });
      }

      // 7. Static Web App (public/index.html)
      const filePath = path.join(PUBLIC_DIR, url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, ""));
      if (filePath.startsWith(PUBLIC_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath).toLowerCase();
        const mime = { ".html": "text/html; charset=utf-8", ".js": "application/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json" }[ext] || "application/octet-stream";
        res.writeHead(200, { "Content-Type": mime });
        fs.createReadStream(filePath).pipe(res);
        return;
      }

      sendJson(res, 404, { error: "Not Found" });
    } catch (err) {
      sendJson(res, 400, { error: err?.message || "Unexpected error" });
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const srv = createServer();
  srv.listen(PORT, () => {
    console.log(`SolCheck Guard running at http://localhost:${PORT}`);
    console.log(`  - Web App:        http://localhost:${PORT}/`);
    console.log(`  - Token API:      http://localhost:${PORT}/api/check?mint=JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN`);
    console.log(`  - Solana Blink:   http://localhost:${PORT}/api/actions/check?mint=JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN`);
  });
}
