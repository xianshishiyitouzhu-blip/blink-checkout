#!/usr/bin/env node
/**
 * BlinkCheckout — HTTP Server + Solana Actions / Blinks v2.1.3 Checkout Engine
 * Launch: `npm start` -> http://127.0.0.1:8796
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CURATED_SOLANA_TOKENS,
  SUPPORTED_FIATS,
  convertLocalFiatToUsdc,
  quotePayWithAnyToken,
} from "./coingecko_service.mjs";
import { renderQrCodeSvg } from "./qr_svg.mjs";
import {
  CIRCLE_USDC_MINT,
  buildSolanaActionUnsignedTx,
  buildSolanaPayUri,
  fetchWalletHoldings,
  generateReferencePubkey,
  inspectSplMintOnChain,
  isValidSolanaPubkey,
} from "./solana_service.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "..", "public");

// Official Solana Actions v2.1.3 CORS & Blockchain headers
const ACTIONS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Action-Version, X-Blockchain-Ids",
  "Access-Control-Expose-Headers": "X-Action-Version, X-Blockchain-Ids",
  "X-Action-Version": "2.1.3",
  "X-Blockchain-Ids": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
};

const MIME_MAP = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

// Default demo merchant receiving USDC on Solana (valid 32-byte pubkey)
const DEFAULT_MERCHANT_SOL = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

export function createBlinkCheckoutServer() {
  const sessions = new Map();
  let nextSeq = 101;

  async function createCheckoutSession({
    merchantName = "Kissa Roastery & Bakery",
    itemTitle = "2x Specialty Matcha Latte & Almond Croissant",
    fiatCurrency = "EUR",
    fiatAmount = "18.50",
    merchantWallet = DEFAULT_MERCHANT_SOL,
  }) {
    if (!isValidSolanaPubkey(merchantWallet)) {
      throw new Error("Invalid merchant Solana Base58 wallet address.");
    }
    const conversion = await convertLocalFiatToUsdc(fiatAmount, fiatCurrency);
    const id = `chk_${nextSeq++}`;
    const reference = generateReferencePubkey();
    const solanaPayUri = buildSolanaPayUri({
      recipient: merchantWallet,
      settledUsdc: conversion.settledUsdc,
      reference,
      label: merchantName,
      message: `${itemTitle} (${conversion.fiatSymbol}${conversion.fiatAmount} ${conversion.fiatCurrency})`,
      memo: `BlinkCheckout:${id}`,
    });
    const qrSvg = renderQrCodeSvg(solanaPayUri, 204);

    const session = {
      id,
      merchantName,
      itemTitle,
      merchantWallet,
      reference,
      conversion,
      solanaPayUri,
      qrSvg,
      actionPath: `/api/actions/pay/${id}`,
      createdAt: new Date().toISOString(),
    };
    sessions.set(id, session);
    return session;
  }

  // Pre-seed a ready checkout session on boot
  const initPromise = createCheckoutSession({});

  const server = http.createServer(async (req, res) => {
    await initPromise;
    const hostHdr = req.headers.host || "127.0.0.1:8796";
    const url = new URL(req.url || "/", `http://${hostHdr}`);
    const route = url.pathname;

    if (req.method === "OPTIONS") {
      res.writeHead(204, ACTIONS_HEADERS);
      return res.end();
    }

    const sendJson = (status, payload, extraHeaders = {}) => {
      const buf = Buffer.from(JSON.stringify(payload), "utf8");
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": buf.length,
        "Cache-Control": "no-store",
        ...ACTIONS_HEADERS,
        ...extraHeaders,
      });
      res.end(buf);
    };

    const readBody = () =>
      new Promise((resolve, reject) => {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8").trim();
          if (!raw) return resolve({});
          try {
            resolve(JSON.parse(raw));
          } catch (e) {
            reject(e);
          }
        });
        req.on("error", reject);
      });

    try {
      // 1. Solana Actions Discovery Root (`/actions.json`)
      if (req.method === "GET" && route === "/actions.json") {
        return sendJson(200, {
          rules: [
            { pathPattern: "/checkout/*", apiPath: "/api/actions/pay/*" },
            { pathPattern: "/api/actions/pay/**", apiPath: "/api/actions/pay/**" },
          ],
        });
      }

      // 2. Solana Action / Blink GET & POST (`/api/actions/pay/:id`)
      if (route.startsWith("/api/actions/pay/")) {
        const sessionId = route.split("/").pop();
        const sess = sessions.get(sessionId) || Array.from(sessions.values())[0];
        if (!sess) return sendJson(404, { message: "Checkout session not found." });

        if (req.method === "GET") {
          const [qSol, qBonk, qJup] = await Promise.all([
            quotePayWithAnyToken({
              mintAddress: "So11111111111111111111111111111111111111112",
              settledUsdc: sess.conversion.settledUsdc,
            }),
            quotePayWithAnyToken({
              mintAddress: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
              settledUsdc: sess.conversion.settledUsdc,
            }),
            quotePayWithAnyToken({
              mintAddress: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
              settledUsdc: sess.conversion.settledUsdc,
            }),
          ]);

          return sendJson(200, {
            type: "action",
            icon: `http://${hostHdr}/blink-icon.svg`,
            title: `${sess.merchantName} — ${sess.conversion.fiatSymbol}${sess.conversion.fiatAmount} ${sess.conversion.fiatCurrency}`,
            description: `${sess.itemTitle}. Powered by CoinGecko multi-fiat rates & pool liquidity check -> settles ${sess.conversion.settledUsdc.toFixed(2)} USDC on Solana.`,
            label: `Pay ${sess.conversion.settledUsdc.toFixed(2)} USDC`,
            links: {
              actions: [
                {
                  type: "transaction",
                  label: `Pay ${sess.conversion.settledUsdc.toFixed(2)} USDC`,
                  href: `/api/actions/pay/${sess.id}?mint=${CIRCLE_USDC_MINT}`,
                },
                {
                  type: "transaction",
                  label: `Pay ~${qSol.requiredTokenAmount} SOL`,
                  href: `/api/actions/pay/${sess.id}?mint=So11111111111111111111111111111111111111112`,
                },
                {
                  type: "transaction",
                  label: `Pay ~${qBonk.requiredTokenAmount} BONK`,
                  href: `/api/actions/pay/${sess.id}?mint=DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263`,
                },
                {
                  type: "transaction",
                  label: `Pay ~${qJup.requiredTokenAmount} JUP`,
                  href: `/api/actions/pay/${sess.id}?mint=JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN`,
                },
              ],
            },
          });
        }

        if (req.method === "POST") {
          const body = await readBody();
          const account = String(body.account || "").trim();
          if (!isValidSolanaPubkey(account)) {
            return sendJson(400, { message: "Invalid payer Solana account in Action request." });
          }
          const mint = url.searchParams.get("mint") || CIRCLE_USDC_MINT;
          const quote = await quotePayWithAnyToken({
            mintAddress: mint,
            settledUsdc: sess.conversion.settledUsdc,
          });
          if (quote.safetyTier === "BLOCKED_RED") {
            return sendJson(400, { message: quote.plainEnglishAdvice });
          }

          const lamportsIfSol =
            mint === "So11111111111111111111111111111111111111112" ? BigInt(quote.requiredRawUnits) : 5000n;
          const built = await buildSolanaActionUnsignedTx({
            payerPubkey: account,
            merchantPubkey: sess.merchantWallet,
            referencePubkey: sess.reference,
            invoiceId: sess.id,
            payTokenSymbol: quote.token.symbol,
            lamportsIfSol,
          });

          return sendJson(200, {
            type: "transaction",
            transaction: built.transactionBase64,
            message: `${sess.merchantName}: Settling ${sess.conversion.settledUsdc.toFixed(2)} USDC via ${quote.requiredTokenAmount} ${quote.token.symbol}`,
          });
        }
      }

      // 3. Consumer Web App REST APIs
      if (req.method === "GET" && route === "/api/bootstrap") {
        const current = Array.from(sessions.values()).pop();
        return sendJson(200, {
          ok: true,
          fiats: SUPPORTED_FIATS,
          curatedTokens: CURATED_SOLANA_TOKENS,
          activeSession: current,
        });
      }

      if (req.method === "POST" && route === "/api/checkout/create") {
        const body = await readBody();
        const session = await createCheckoutSession(body);
        return sendJson(200, { ok: true, session });
      }

      if (req.method === "POST" && route === "/api/checkout/quote-token") {
        const body = await readBody();
        const mintAddress = String(body.mintAddress || "").trim();
        const settledUsdc = Number(body.settledUsdc || 10);

        let mintSecurity = null;
        if (body.checkOnChainMint !== false && isValidSolanaPubkey(mintAddress)) {
          try {
            mintSecurity = await inspectSplMintOnChain(mintAddress);
          } catch {
            mintSecurity = null;
          }
        }

        const quote = await quotePayWithAnyToken({ mintAddress, settledUsdc, mintSecurity });
        return sendJson(200, { ok: true, quote, mintSecurity });
      }

      if (req.method === "GET" && route === "/api/wallet/holdings") {
        const wallet = url.searchParams.get("address") || "";
        const data = await fetchWalletHoldings(wallet);
        return sendJson(200, { ok: true, walletData: data });
      }

      // 4. Static Assets
      if (req.method === "GET") {
        const rel = route === "/" ? "index.html" : route.replace(/^\/+/, "");
        const filePath = path.resolve(PUBLIC_DIR, rel);
        if (filePath.startsWith(PUBLIC_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const ext = path.extname(filePath).toLowerCase();
          const data = fs.readFileSync(filePath);
          res.writeHead(200, {
            "Content-Type": MIME_MAP[ext] || "application/octet-stream",
            "Content-Length": data.length,
            "Cache-Control": "no-store",
          });
          return res.end(data);
        }
      }

      return sendJson(404, { ok: false, error: `Unknown route: ${route}` });
    } catch (err) {
      return sendJson(400, { ok: false, error: err.message });
    }
  });

  return { server, sessions };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8796);
  const host = process.env.HOST || "127.0.0.1";
  const { server } = createBlinkCheckoutServer();
  server.listen(port, host, () => {
    console.log("======================================================================");
    console.log("  BlinkCheckout — Local-Currency Solana Pay & Any-Token Blinks v1.0.0");
    console.log(`  Consumer Checkout UI : http://${host}:${port}`);
    console.log(`  Solana Actions Root  : http://${host}:${port}/actions.json`);
    console.log("======================================================================");
  });
}
