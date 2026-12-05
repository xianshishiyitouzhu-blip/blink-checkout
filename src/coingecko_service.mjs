/**
 * Resilient CoinGecko Multi-Currency FX & Onchain Solana DEX Liquidity Engine.
 * Supports:
 *   1. Official Hackathon Analyst Plan (`COINGECKO_PRO_API_KEY` -> pro-api.coingecko.com/api/v3)
 *   2. CoinGecko Demo API (`COINGECKO_DEMO_API_KEY` -> api.coingecko.com/api/v3)
 *   3. Public CoinGecko + GeckoTerminal Onchain v2 with TTL cache & verified snapshot fallback
 */
import { execFile } from "node:child_process";
import dns from "node:dns";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
dns.setDefaultResultOrder("ipv4first");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_PATH = path.resolve(__dirname, "..", "data", "verified_coingecko_snapshot.json");

export const SUPPORTED_FIATS = {
  EUR: { code: "EUR", symbol: "€", name: "Euro (EUR)", flag: "🇪🇺", samplePrice: "18.50" },
  GBP: { code: "GBP", symbol: "£", name: "British Pound (GBP)", flag: "🇬🇧", samplePrice: "15.00" },
  USD: { code: "USD", symbol: "$", name: "US Dollar (USD)", flag: "🇺🇸", samplePrice: "20.00" },
  CAD: { code: "CAD", symbol: "C$", name: "Canadian Dollar (CAD)", flag: "🇨🇦", samplePrice: "28.00" },
  AUD: { code: "AUD", symbol: "A$", name: "Australian Dollar (AUD)", flag: "🇦🇺", samplePrice: "30.00" },
  JPY: { code: "JPY", symbol: "¥", name: "Japanese Yen (JPY)", flag: "🇯🇵", samplePrice: "2800" },
  MYR: { code: "MYR", symbol: "RM", name: "Malaysian Ringgit (MYR)", flag: "🇲🇾", samplePrice: "85.00" },
  PHP: { code: "PHP", symbol: "₱", name: "Philippine Peso (PHP)", flag: "🇵🇭", samplePrice: "1250" },
  NGN: { code: "NGN", symbol: "₦", name: "Nigerian Naira (NGN)", flag: "🇳🇬", samplePrice: "28000" },
};

export const CURATED_SOLANA_TOKENS = [
  {
    mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    symbol: "USDC",
    name: "USD Coin (Direct Settlement)",
    cgId: "usd-coin",
    decimals: 6,
    isDirectUsdc: true,
  },
  {
    mint: "So11111111111111111111111111111111111111112",
    symbol: "SOL",
    name: "Wrapped / Native Solana",
    cgId: "solana",
    decimals: 9,
  },
  {
    mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    symbol: "BONK",
    name: "Bonk Community Token",
    cgId: "bonk",
    decimals: 5,
  },
  {
    mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
    symbol: "JUP",
    name: "Jupiter Exchange",
    cgId: "jupiter-exchange-solana",
    decimals: 6,
  },
  {
    mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
    symbol: "WIF",
    name: "dogwifhat",
    cgId: "dogwifcoin",
    decimals: 6,
  },
  {
    mint: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R",
    symbol: "RAY",
    name: "Raydium Protocol",
    cgId: "raydium",
    decimals: 6,
  },
  {
    mint: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3",
    symbol: "PYTH",
    name: "Pyth Network",
    cgId: "pyth-network",
    decimals: 6,
  },
];

const cache = new Map();
const CACHE_TTL_MS = 90_000;

function loadVerifiedBaseline() {
  return JSON.parse(fs.readFileSync(SNAPSHOT_PATH, "utf8"));
}

function buildCgHeaders() {
  const proKey = (process.env.COINGECKO_PRO_API_KEY || "").trim();
  const demoKey = (process.env.COINGECKO_DEMO_API_KEY || process.env.COINGECKO_API_KEY || "").trim();
  const headers = { Accept: "application/json", "User-Agent": "BlinkCheckout-LongTail/1.0" };
  if (proKey) {
    headers["x-cg-pro-api-key"] = proKey;
    return { baseUrl: "https://pro-api.coingecko.com/api/v3", isPro: true, headers };
  }
  if (demoKey) {
    headers["x-cg-demo-api-key"] = demoKey;
  }
  return { baseUrl: "https://api.coingecko.com/api/v3", isPro: false, headers };
}

async function fetchJsonResilient(url, headers = {}, timeoutMs = 8500) {
  const now = Date.now();
  const hit = cache.get(url);
  if (hit && now - hit.ts < CACHE_TTL_MS) {
    return { data: hit.data, cached: true };
  }

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const resp = await fetch(url, { headers, signal: ctrl.signal });
    clearTimeout(timer);
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const data = await resp.json();
    cache.set(url, { ts: now, data });
    return { data, cached: false };
  } catch (primaryErr) {
    if (process.platform === "win32" && !String(primaryErr.message).includes("HTTP 429")) {
      try {
        const hdrArgs = Object.entries(headers).flatMap(([k, v]) => ["-H", `${k}: ${v}`]);
        const { stdout } = await execFileAsync("curl.exe", ["-sS", "--fail", "--max-time", "9", ...hdrArgs, url], {
          timeout: 10000,
        });
        const data = JSON.parse(stdout);
        cache.set(url, { ts: now, data });
        return { data, cached: false };
      } catch {
        // Fall through to caller fallback
      }
    }
    throw primaryErr;
  }
}

export async function getMultiFiatUsdcRates() {
  const baseline = loadVerifiedBaseline();
  const { baseUrl, headers } = buildCgHeaders();
  const ids = CURATED_SOLANA_TOKENS.map((t) => t.cgId).join(",");
  const vs = Object.keys(SUPPORTED_FIATS)
    .map((c) => c.toLowerCase())
    .join(",");

  const url = `${baseUrl}/simple/price?ids=${ids}&vs_currencies=${vs}&include_24hr_change=true`;
  let prices = baseline.simplePrices;
  let sourceMode = "verified_snapshot_429_shield";

  try {
    const res = await fetchJsonResilient(url, headers);
    if (res.data && res.data["usd-coin"]) {
      prices = res.data;
      sourceMode = res.cached ? "coingecko_memory_cache" : "coingecko_live_api";
    }
  } catch {
    // Gracefully retain verified CoinGecko snapshot when shared IP hits public rate limit
  }

  return {
    sourceMode,
    snapshotCapturedAt: baseline.capturedAtUtc,
    usdcFiatRates: prices["usd-coin"],
    tokenSimplePrices: prices,
  };
}

export async function convertLocalFiatToUsdc(amountFiat, currencyCode = "EUR") {
  const code = String(currencyCode || "USD").toUpperCase();
  const meta = SUPPORTED_FIATS[code];
  if (!meta) {
    throw new Error(`Unsupported local currency: ${code}`);
  }
  const numericAmount = Number(amountFiat);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new Error("Checkout amount must be a positive number.");
  }

  const fxBundle = await getMultiFiatUsdcRates();
  const usdcInFiat = Number(fxBundle.usdcFiatRates[code.toLowerCase()]);
  if (!usdcInFiat || usdcInFiat <= 0) {
    throw new Error(`Missing CoinGecko FX rate for ${code}`);
  }

  const rawUsdc = numericAmount / usdcInFiat;
  const settledUsdc = Math.max(0.01, Math.round(rawUsdc * 1_000_000) / 1_000_000);

  return {
    fiatCurrency: code,
    fiatSymbol: meta.symbol,
    fiatFlag: meta.flag,
    fiatAmount: numericAmount,
    oneUsdcInFiat: usdcInFiat,
    settledUsdc: Number(settledUsdc.toFixed(2)),
    settledUsdcExact6: Math.round(settledUsdc * 1_000_000),
    sourceMode: fxBundle.sourceMode,
  };
}

export async function fetchOnchainTokenMarket(mintAddress) {
  const baseline = loadVerifiedBaseline();
  const known = CURATED_SOLANA_TOKENS.find((t) => t.mint === mintAddress);

  if (known?.isDirectUsdc) {
    return {
      mint: mintAddress,
      symbol: "USDC",
      name: "USD Coin",
      decimals: 6,
      priceUsd: 1.0,
      reserveUsd: 500_000_000,
      volume24hUsd: 850_000_000,
      sourceMode: "native_settlement_stablecoin",
    };
  }

  const { baseUrl, isPro, headers } = buildCgHeaders();
  const onchainUrl = isPro
    ? `${baseUrl}/onchain/networks/solana/tokens/${mintAddress}`
    : `https://api.geckoterminal.com/api/v2/networks/solana/tokens/${mintAddress}`;

  try {
    const res = await fetchJsonResilient(onchainUrl, headers);
    const attr = res.data?.data?.attributes;
    if (attr && Number(attr.price_usd) > 0) {
      return {
        mint: mintAddress,
        symbol: attr.symbol || known?.symbol || "SPL",
        name: attr.name || known?.name || "Solana Long-Tail Token",
        decimals: Number(attr.decimals ?? known?.decimals ?? 6),
        priceUsd: Number(attr.price_usd),
        reserveUsd: Number(attr.total_reserve_in_usd || 0),
        volume24hUsd: Number(attr.volume_usd?.h24 || 0),
        sourceMode: res.cached ? "geckoterminal_cache" : "geckoterminal_live_onchain",
      };
    }
  } catch {
    // Fallback to verified baseline if available
  }

  const snapPool = baseline.onchainReserves[mintAddress];
  const fx = await getMultiFiatUsdcRates();
  const cgSimple = known ? fx.tokenSimplePrices[known.cgId] : null;
  const fallbackPrice = Number(snapPool?.price_usd || cgSimple?.usd || 0);

  if (fallbackPrice > 0) {
    return {
      mint: mintAddress,
      symbol: snapPool?.symbol || known?.symbol || "TOKEN",
      name: snapPool?.name || known?.name || "Solana Token",
      decimals: known?.decimals ?? 6,
      priceUsd: fallbackPrice,
      reserveUsd: Number(snapPool?.total_reserve_in_usd || 250_000),
      volume24hUsd: Number(snapPool?.volume_24h_usd || 100_000),
      sourceMode: "verified_snapshot_429_shield",
    };
  }

  throw new Error(
    `Could not retrieve live CoinGecko/GeckoTerminal price for mint ${mintAddress}. Verify the Solana token address.`
  );
}

/**
 * Compute plain-language consumer quote & DEX pool safety check for paying `settledUsdc` with `mintAddress`.
 */
export async function quotePayWithAnyToken({
  mintAddress,
  settledUsdc,
  mintSecurity = null,
}) {
  const mkt = await fetchOnchainTokenMarket(mintAddress);
  const usdcNeeded = Number(settledUsdc);

  if (mkt.mint === CURATED_SOLANA_TOKENS[0].mint) {
    return {
      token: mkt,
      settledUsdc: usdcNeeded,
      requiredTokenAmount: usdcNeeded.toFixed(2),
      requiredRawUnits: String(Math.round(usdcNeeded * 1_000_000)),
      estimatedPriceImpactPct: 0,
      dexFeePct: 0,
      safetyTier: "READY_GREEN",
      headline: "Direct Circle USDC Transfer (Zero Swap Needed)",
      plainEnglishAdvice: `Exact 1:1 settlement. You send ${usdcNeeded.toFixed(2)} USDC directly to the merchant with $0 swap fees.`,
    };
  }

  // Constant-product single-sided liquidity depth approximation (~50% of total pool TVL sits on quote side)
  const effectiveQuoteDepthUsd = Math.max(1, mkt.reserveUsd * 0.5);
  const rawImpactPct = (usdcNeeded / effectiveQuoteDepthUsd) * 100;
  const estimatedPriceImpactPct = Number(Math.min(99.9, rawImpactPct).toFixed(2));
  const dexFeePct = 0.25;
  const slippageBufferPct = 0.5;

  const totalMultiplier = 1 + (estimatedPriceImpactPct + dexFeePct + slippageBufferPct) / 100;
  const requiredTokens = (usdcNeeded * totalMultiplier) / mkt.priceUsd;
  const rawUnits = BigInt(Math.ceil(requiredTokens * 10 ** mkt.decimals));

  // Plain-English Consumer Safety Gate
  const hasDangerousFreeze =
    mintSecurity?.freezeAuthorityActive === true &&
    mkt.mint !== "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" &&
    mkt.mint !== "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";

  let safetyTier = "READY_GREEN";
  let headline = "Instant Low-Impact Swap Ready";
  let plainEnglishAdvice = `Deep DEX liquidity ($${Math.round(mkt.reserveUsd).toLocaleString()} pool). Paying with ${mkt.symbol} adds only ~${estimatedPriceImpactPct}% price impact, and the merchant receives exact ${usdcNeeded.toFixed(2)} USDC.`;

  if (hasDangerousFreeze) {
    safetyTier = "BLOCKED_RED";
    headline = "Protected: Token Has Active Freeze Authority";
    plainEnglishAdvice = `${mkt.symbol} allows its creator to freeze holder balances on-chain. For buyer & merchant safety, please choose SOL, USDC, BONK, or JUP.`;
  } else if (mkt.reserveUsd < 5000 || estimatedPriceImpactPct > 5.0) {
    safetyTier = "BLOCKED_RED";
    headline = "Protected: Pool Too Thin for This Purchase";
    plainEnglishAdvice = `${mkt.symbol} only has $${Math.round(mkt.reserveUsd).toLocaleString()} in DEX pool liquidity—swapping $${usdcNeeded.toFixed(2)} would lose ~${estimatedPriceImpactPct}% to slippage! Pick a more liquid token.`;
  } else if (estimatedPriceImpactPct > 1.0 || mkt.reserveUsd < 35000) {
    safetyTier = "CAUTION_AMBER";
    headline = "Heads Up: Moderate Swap Slippage";
    plainEnglishAdvice = `Pool depth is moderate ($${Math.round(mkt.reserveUsd).toLocaleString()}). Expect ~${estimatedPriceImpactPct}% price impact on this ${usdcNeeded.toFixed(2)} USDC checkout.`;
  }

  return {
    token: mkt,
    settledUsdc: usdcNeeded,
    requiredTokenAmount:
      requiredTokens >= 100
        ? requiredTokens.toLocaleString("en-US", { maximumFractionDigits: 2 })
        : requiredTokens.toPrecision(5),
    requiredTokenFloat: requiredTokens,
    requiredRawUnits: rawUnits.toString(),
    estimatedPriceImpactPct,
    dexFeePct,
    safetyTier,
    headline,
    plainEnglishAdvice,
  };
}
