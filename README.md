# ⚡ BlinkCheckout

**Price in Local Currency. Pay with Any Solana Token. Settle in Circle USDC.**

Built from scratch in December 2026 for the **Superteam × CoinGecko "Long Tail" Hackathon — Track: Consumer Apps with CoinGecko Data**.

---

## 1. Everyday Consumer Problem

Local cafés, indie studios, and online creators price goods in their home currency (**EUR, GBP, JPY, PHP, NGN, MYR, CAD, AUD**)—not crypto tickers. Meanwhile, everyday Solana users hold a diverse long tail of tokens (`SOL`, `BONK`, `JUP`, `WIF`, `RAY`, `PYTH`, and millions of SPL tokens) rather than keeping idle `USDC` ready for checkout.

Existing crypto checkouts force consumers to manually swap tokens across multi-tab DEX interfaces—exposing newcomers to **thin-pool slippage traps** and **malicious freeze-authority tokens**.

**BlinkCheckout** turns all of that complexity into a single, jargon-free two-step checkout:
1. **Merchant** enters a price in any of **9 local currencies** (e.g., `€18.50 EUR` or `₱1,250 PHP`) and instantly gets a camera-scannable **Solana Pay QR code** + a shareable **Solana Action / Blink URL** denominated in exact **Circle USDC**.
2. **Customer** picks *any* Solana token they already hold. BlinkCheckout checks **CoinGecko live FX**, **on-chain DEX pool liquidity**, and **Solana Mainnet SPL Mint security (`freezeAuthority`)**, translating the result into a plain-English **Green / Amber / Red** safety verdict before building a 1-click **Solana Actions v2.1.3** transaction.

---

## 2. How CoinGecko API & Solana Power BlinkCheckout

```mermaid
flowchart LR
    M["Merchant Bill (€ / £ / ¥ / ₱ / ₦)"] -->|"CoinGecko /simple/price Multi-Fiat FX"| FX["Exact Circle USDC Target"]
    C["Customer's Held SPL Token"] -->|"CoinGecko /onchain & GeckoTerminal Pool TVL"| LIQ["Slippage & Liquidity Gate"]
    C -->|"Solana Mainnet getAccountInfo (82B Mint)"| SEC["Freeze & Mint Authority Check"]
    FX & LIQ & SEC --> VERDICT["Plain-English Safety Verdict (Green / Amber / Red)"]
    VERDICT -->|"Solana Pay QR + Actions v2.1.3"| TX["Unsigned Mainnet Tx (Recent Blockhash + Reference Memo)"]
```

### CoinGecko API Integration (`src/coingecko_service.mjs`)
- **Multi-Fiat Conversion (`/api/v3/simple/price`)**: Converts `EUR`, `GBP`, `USD`, `CAD`, `AUD`, `JPY`, `MYR`, `PHP`, and `NGN` bills into exact 6-decimal Solana Circle `USDC` (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`).
- **Long-Tail Token Pricing & DEX Pool Depth (`/onchain/networks/solana/tokens/{mint}`)**: Automatically upgrades to CoinGecko's **Analyst Plan Pro API** (`pro-api.coingecko.com/api/v3`) when `COINGECKO_PRO_API_KEY` is set in the environment, with zero-key public support and intelligent TTL caching.
- **Plain-Language Consumer Protection**: Blocks payments automatically (`BLOCKED_RED`) when a long-tail token's DEX pool depth (`reserve_in_usd`) is too thin (`>5%` price loss) or carries an active non-whitelisted `freezeAuthority`.

### Solana Integration (`src/solana_service.mjs` & `src/qr_svg.mjs`)
- **Live Solana Mainnet Binary SPL Mint Inspection**: Reads raw `82`-byte SPL Mint account data via `getAccountInfo` on `https://api.mainnet-beta.solana.com` to verify `decimals`, `supply`, `mintAuthority`, and `freezeAuthority` in real time.
- **Live Wallet Holdings Discovery**: Scans any connected Phantom/Solflare wallet (or pasted Base58 address) via `getBalance` + `getTokenAccountsByOwner`.
- **Solana Actions & Blinks v2.1.3 Compliant (`/actions.json` & `/api/actions/pay/:id`)**: Serves full `X-Action-Version: 2.1.3` and `X-Blockchain-Ids: solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp` headers and serializes valid unsigned Solana transactions anchored to a live Mainnet `recentBlockhash` and a unique `reference` pubkey.
- **Zero-Dependency ISO/IEC 18004 QR SVG Encoder**: Generates genuine camera-scannable Solana Pay QR codes in pure JavaScript with zero external npm packages.

---

## 3. Run Locally in 5 Seconds (Zero `npm install` Needed!)

BlinkCheckout uses **100% pure Node.js (v20+) standard library modules**—no third-party packages required, and **zero hardcoded API keys**.

### Optional: Enable Complimentary Hackathon Analyst API Key
```bash
export COINGECKO_PRO_API_KEY="your_analyst_key_here"
# (Works out-of-the-box without a key as well!)
```

### 1. Run End-to-End Automated Test Suite (5 Suites)
```bash
npm test
```

### 2. Start the Consumer Checkout Web App & Blink Server
```bash
npm start
# Open http://127.0.0.1:8796
```

### 3. Run via Docker
```bash
docker build -t blink-checkout .
docker run --rm -p 8796:8796 blink-checkout
```

---

## License
MIT License — Built freshly from scratch in December 2026 for **Superteam × CoinGecko Long Tail Hackathon**.
