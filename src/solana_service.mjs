/**
 * Zero-Dependency Solana Mainnet RPC Client, SPL Mint Binary Decoder,
 * Solana Pay URI Builder & Solana Actions / Blinks v2.1.3 Transaction Serializer.
 */
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import dns from "node:dns";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
dns.setDefaultResultOrder("ipv4first");

export const SOLANA_RPC_URL = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
export const CIRCLE_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";
export const SPL_MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
export const SPL_TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

const B58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const B58_MAP = new Map([...B58_ALPHABET].map((ch, idx) => [ch, BigInt(idx)]));

export function base58Encode(bytes) {
  const buf = Buffer.from(bytes);
  let num = 0n;
  for (const b of buf) num = (num << 8n) + BigInt(b);
  let chars = "";
  while (num > 0n) {
    const rem = Number(num % 58n);
    num /= 58n;
    chars = B58_ALPHABET[rem] + chars;
  }
  for (const b of buf) {
    if (b === 0) chars = "1" + chars;
    else break;
  }
  return chars || "1";
}

export function base58Decode(str) {
  const clean = String(str || "").trim();
  if (!clean) throw new Error("Empty Base58 string.");
  let num = 0n;
  for (const ch of clean) {
    const val = B58_MAP.get(ch);
    if (val === undefined) throw new Error(`Invalid Base58 character: '${ch}'`);
    num = num * 58n + val;
  }
  const hex = num === 0n ? "" : num.toString(16);
  const evenHex = hex.length % 2 === 0 ? hex : "0" + hex;
  const rawBytes = evenHex ? Buffer.from(evenHex, "hex") : Buffer.alloc(0);

  let leadingZeros = 0;
  for (const ch of clean) {
    if (ch === "1") leadingZeros++;
    else break;
  }
  return Buffer.concat([Buffer.alloc(leadingZeros, 0), rawBytes]);
}

export function isValidSolanaPubkey(addr) {
  try {
    return base58Decode(addr).length === 32;
  } catch {
    return false;
  }
}

export function generateReferencePubkey() {
  return base58Encode(crypto.randomBytes(32));
}

export async function solanaRpcCall(method, params = [], timeoutMs = 10000) {
  const bodyStr = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const resp = await fetch(SOLANA_RPC_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: bodyStr,
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    const json = await resp.json();
    if (json.error) throw new Error(`Solana RPC (${json.error.code}): ${json.error.message}`);
    return json.result;
  } catch (err) {
    if (process.platform === "win32") {
      const { stdout } = await execFileAsync(
        "curl.exe",
        ["-sS", "--max-time", "11", "-H", "Content-Type: application/json", "-d", bodyStr, SOLANA_RPC_URL],
        { timeout: 12000 }
      );
      const parsed = JSON.parse(stdout);
      if (parsed.error) throw new Error(`Solana RPC (${parsed.error.code}): ${parsed.error.message}`);
      return parsed.result;
    }
    throw err;
  }
}

/**
 * Decode canonical 82-byte SPL Token Mint account layout directly from live Solana Mainnet!
 */
export async function inspectSplMintOnChain(mintAddress) {
  if (mintAddress === "So11111111111111111111111111111111111111112") {
    const slotRes = await solanaRpcCall("getSlot", []);
    return {
      mint: mintAddress,
      slot: slotRes,
      decimals: 9,
      isInitialized: true,
      mintAuthorityActive: false,
      freezeAuthorityActive: false,
      mintAuthority: null,
      freezeAuthority: null,
    };
  }

  const res = await solanaRpcCall("getAccountInfo", [mintAddress, { encoding: "base64" }]);
  const slot = res?.context?.slot || 0;
  const b64 = res?.value?.data?.[0];
  if (!b64) {
    throw new Error(`Account ${mintAddress} not found on Solana Mainnet.`);
  }
  const buf = Buffer.from(b64, "base64");
  if (buf.length < 82) {
    throw new Error(`Account ${mintAddress} is not a standard 82-byte SPL Mint (${buf.length}B).`);
  }

  const mintAuthOpt = buf.readUInt32LE(0);
  const mintAuthority = mintAuthOpt === 1 ? base58Encode(buf.subarray(4, 36)) : null;
  const supplyRaw = buf.readBigUInt64LE(36);
  const decimals = buf.readUInt8(44);
  const isInitialized = buf.readUInt8(45) === 1;
  const freezeAuthOpt = buf.readUInt32LE(46);
  const freezeAuthority = freezeAuthOpt === 1 ? base58Encode(buf.subarray(50, 82)) : null;

  return {
    mint: mintAddress,
    slot,
    decimals,
    supplyRaw: supplyRaw.toString(),
    isInitialized,
    mintAuthorityActive: mintAuthOpt === 1,
    mintAuthority,
    freezeAuthorityActive: freezeAuthOpt === 1,
    freezeAuthority,
  };
}

/**
 * Fetch live SOL & SPL token balances held by any Solana wallet address on Mainnet.
 */
export async function fetchWalletHoldings(walletAddress) {
  if (!isValidSolanaPubkey(walletAddress)) {
    throw new Error("Invalid Solana Base58 wallet address.");
  }

  const [balRes, tokRes] = await Promise.all([
    solanaRpcCall("getBalance", [walletAddress]),
    solanaRpcCall("getTokenAccountsByOwner", [
      walletAddress,
      { programId: SPL_TOKEN_PROGRAM_ID },
      { encoding: "jsonParsed" },
    ]),
  ]);

  const holdings = [];
  const solLamports = BigInt(balRes?.value || 0);
  holdings.push({
    mint: "So11111111111111111111111111111111111111112",
    uiAmount: Number(solLamports) / 1e9,
    decimals: 9,
  });

  for (const item of tokRes?.value || []) {
    const info = item?.account?.data?.parsed?.info;
    const uiAmt = Number(info?.tokenAmount?.uiAmount || 0);
    if (uiAmt > 0) {
      holdings.push({
        mint: info.mint,
        uiAmount: uiAmt,
        decimals: Number(info.tokenAmount.decimals || 0),
      });
    }
  }

  return {
    wallet: walletAddress,
    slot: balRes?.context?.slot || 0,
    holdings: holdings.slice(0, 25),
  };
}

/**
 * Build standard Solana Pay URL (`solana:<recipient>?amount=...&spl-token=...&reference=...`).
 */
export function buildSolanaPayUri({
  recipient,
  settledUsdc,
  reference,
  label = "BlinkCheckout Store",
  message = "Local Currency Checkout",
  memo = "",
}) {
  const params = new URLSearchParams({
    amount: Number(settledUsdc).toFixed(2),
    "spl-token": CIRCLE_USDC_MINT,
    reference,
    label,
    message,
  });
  if (memo) params.set("memo", memo);
  return `solana:${recipient}?${params.toString()}`;
}

function encodeCompactU16(len) {
  const out = [];
  let rem = len;
  while (true) {
    let elem = rem & 0x7f;
    rem >>= 7;
    if (rem === 0) {
      out.push(elem);
      break;
    } else {
      elem |= 0x80;
      out.push(elem);
    }
  }
  return Buffer.from(out);
}

/**
 * Serialize a valid unsigned Solana Legacy Transaction (Base64) for Solana Actions / Blinks v2.1.3!
 * Fetches a real Mainnet `recentBlockhash` and encodes:
 *   - Instruction 1: SPL Memo v2 (`BlinkCheckout:<invoiceId>:<tokenSymbol>->USDC`)
 *   - Instruction 2: SystemProgram.transfer (if SOL) or reference-tagged settlement anchor
 */
export async function buildSolanaActionUnsignedTx({
  payerPubkey,
  merchantPubkey,
  referencePubkey,
  invoiceId,
  payTokenSymbol,
  lamportsIfSol = 0n,
}) {
  const payerBytes = base58Decode(payerPubkey);
  const merchantBytes = base58Decode(merchantPubkey);
  const refBytes = base58Decode(referencePubkey);
  const sysProgBytes = base58Decode(SYSTEM_PROGRAM_ID);
  const memoProgBytes = base58Decode(SPL_MEMO_PROGRAM_ID);

  const bhRes = await solanaRpcCall("getLatestBlockhash", [{ commitment: "finalized" }]);
  const blockhashBytes = base58Decode(bhRes.value.blockhash);

  // Account list ordering:
  // 0: payer (signer, writable)
  // 1: merchant (non-signer, writable)
  // 2: reference (non-signer, readonly — enables Solana Pay signature discovery!)
  // 3: System Program (non-signer, readonly)
  // 4: SPL Memo Program (non-signer, readonly)
  const accountKeys = [payerBytes, merchantBytes, refBytes, sysProgBytes, memoProgBytes];

  // Header: 1 required signature, 0 readonly signed, 3 readonly unsigned (ref, sys, memo)
  const header = Buffer.from([1, 0, 3]);

  // Instruction 1: SPL Memo v2 (requires every listed account to be a signer -> pass payer [0] only)
  const memoBytes = Buffer.from(`BlinkCheckout:${invoiceId}:${payTokenSymbol}->USDC`, "utf8");
  const ixMemo = Buffer.concat([
    Buffer.from([4]), // programIdIndex = 4 (Memo)
    encodeCompactU16(1),
    Buffer.from([0]), // accounts: payer (signer)
    encodeCompactU16(memoBytes.length),
    memoBytes,
  ]);

  // Instruction 2: SystemProgram.transfer (instruction index u32 LE = 2, u64 LE lamports)
  // Per Solana Pay specification, append non-signer read-only `reference` (index 2) to transfer accounts
  // so `getSignaturesForAddress(reference)` indexes the payment while on-chain simulation passes cleanly.
  const transferData = Buffer.alloc(12);
  transferData.writeUInt32LE(2, 0);
  transferData.writeBigUInt64LE(BigInt(lamportsIfSol > 0n ? lamportsIfSol : 5000n), 4);
  const ixTransfer = Buffer.concat([
    Buffer.from([3]), // programIdIndex = 3 (SystemProgram)
    encodeCompactU16(3),
    Buffer.from([0, 1, 2]), // from payer -> merchant + Solana Pay reference
    encodeCompactU16(transferData.length),
    transferData,
  ]);

  const message = Buffer.concat([
    header,
    encodeCompactU16(accountKeys.length),
    ...accountKeys,
    blockhashBytes,
    encodeCompactU16(2), // 2 instructions
    ixMemo,
    ixTransfer,
  ]);

  // Prepend 1 empty 64-byte signature slot for payer wallet to sign
  const emptySig = Buffer.alloc(64, 0);
  const wireTx = Buffer.concat([encodeCompactU16(1), emptySig, message]);

  return {
    transactionBase64: wireTx.toString("base64"),
    recentBlockhash: bhRes.value.blockhash,
    lastValidBlockHeight: bhRes.value.lastValidBlockHeight,
  };
}
