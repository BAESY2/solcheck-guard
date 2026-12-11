# SolCheck Guard — Pre-Swap Solana Token Safety & Liquidity Guard

- **Live Public Demo**: https://baesy2.github.io/solcheck-guard/
- **GitHub Repository**: https://github.com/BAESY2/solcheck-guard

![SolCheck Guard Live UI](demo-screenshot.png)

Plain-English pre-swap token safety, on-chain SPL authority verification, live DEX order-flow analysis, **Phantom wallet holdings scanner**, **Solana Blink (Actions v2.1.3)**, and **Telegram Bot** powered by **CoinGecko Onchain / GeckoTerminal API + Solana Mainnet RPC**.

Built for **CoinGecko × Superteam Long Tail Hackathon (Consumer Apps Track)** — every single metric is live, deterministic, and linked directly to its on-chain / CoinGecko source (zero hallucinated or hardcoded figures).

## Features
- **On-Chain SPL Security Verification (Solana Mainnet RPC)**: Checks `Mint Authority`, `Freeze Authority`, `Token-2022` vs standard SPL program, on-chain supply, and top-10 holder concentration (`getAccountInfo` + `getTokenLargestAccounts`).
- **Live Liquidity & Pool Age (CoinGecko Onchain / GeckoTerminal API)**: Pulls top Solana DEX pools (Raydium, Orca, Meteora, PumpSwap), total/top-pool reserve USD, exact pool creation timestamp, FDV/Liquidity ratio, and CoinGecko GT Trust Score.
- **Live 300-Trade Sell-Pressure & Wash-Trade Detector**: Samples the latest 300 real DEX trades on the primary pool to compute exact Buy vs Sell USD share, unique trader wallet diversity, largest single sell, and anomalous trades.
- **Phantom Wallet 1-Click Holdings Audit**: Connect Phantom to list non-zero SPL tokens in your wallet and run a Pre-Swap Guard check on any holding in one click.
- **Solana Actions / Blink API**: Serves `/actions.json` and `/api/actions/check?mint=<MINT>` with standard Solana Actions v2.1.3 CORS headers.
- **Zero-Dependency Telegram Bot**: Run `npm run bot` with `TELEGRAM_BOT_TOKEN` to check any pasted Solana mint or browse `/trending` pools directly inside Telegram.

## Quick Start
```bash
# 1. Run automated unit + live CoinGecko & Solana Mainnet RPC tests (5/5 PASS)
npm test

# 2. Start Web App + Solana Blink API server (default port 3080)
npm start
# Open http://localhost:3080

# 3. Optional: Upgrade to CoinGecko Analyst Pro API (500 RPM)
COINGECKO_API_KEY=your_key_here npm start

# 4. Optional: Start Telegram Bot
TELEGRAM_BOT_TOKEN=your_botfather_token npm run bot
```

## API Endpoints
- `GET /` — Consumer Web App (Phantom Connect + Trending Long-Tail Scanner + Safety Report)
- `GET /api/check?mint=<SOLANA_MINT>` — Full JSON safety report
- `GET /api/trending` — Live trending Solana long-tail pools
- `GET /api/wallet?address=<SOLANA_WALLET>` — Non-zero SPL token holdings for connected wallet
- `GET /actions.json` & `GET /api/actions/check?mint=<SOLANA_MINT>` — Solana Actions / Blink endpoint

---
**More from the author:** [ZEC Route — non-custodial Zcash swaps](https://zecroute.com) · [ZecPocket — non-custodial ZEC wallet](https://zecpocket.com)
