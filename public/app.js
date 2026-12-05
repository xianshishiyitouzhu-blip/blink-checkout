/* BlinkCheckout — Consumer Frontend & Phantom/Solflare + Solana Actions Bridge */

const DEMO_BUYER_PUBKEY = "GThUX1Atko4tqhN2NaiTazWSeFWMuiUvfFnyJyUghFMJ";

let currentSession = null;
let curatedTokens = [];
let selectedMint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"; // Default showcase: BONK -> USDC!
let connectedPubkey = "";
let debounceTimer = null;

function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function apiPost(route, payload = {}) {
  const r = await fetch(route, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return await r.json();
}

function debouncedUpdateBill() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => createOrUpdateBill(), 280);
}

function applyMerchantPreset(store, item, currency, amount, btnEl) {
  document.querySelectorAll(".preset-chip").forEach((c) => c.classList.remove("active"));
  if (btnEl) btnEl.classList.add("active");
  document.getElementById("merchantNameInput").value = store;
  document.getElementById("itemTitleInput").value = item;
  document.getElementById("fiatSelect").value = currency;
  document.getElementById("fiatAmountInput").value = amount;
  createOrUpdateBill();
}

function renderSessionReceipt(sess) {
  currentSession = sess;
  const c = sess.conversion;
  const zeroDec = c.fiatCurrency === "JPY";
  const fmtFiat = Number(c.fiatAmount).toLocaleString("en-US", {
    minimumFractionDigits: zeroDec ? 0 : 2,
    maximumFractionDigits: zeroDec ? 0 : 2,
  });
  document.getElementById("qrContainer").innerHTML = sess.qrSvg;
  document.getElementById("receiptStore").textContent = `${sess.merchantName} · ${sess.itemTitle}`;
  document.getElementById("receiptFiat").textContent = `${c.fiatSymbol}${fmtFiat} ${c.fiatCurrency}`;
  document.getElementById("receiptUsdc").textContent = `Settles ${c.settledUsdc.toFixed(2)} USDC to Merchant`;
  document.getElementById("receiptRate").textContent = `1 USDC = ${c.fiatSymbol}${c.oneUsdcInFiat} (${c.sourceMode})`;
}

async function createOrUpdateBill() {
  const merchantName = document.getElementById("merchantNameInput").value.trim() || "Store";
  const itemTitle = document.getElementById("itemTitleInput").value.trim() || "Order";
  const fiatCurrency = document.getElementById("fiatSelect").value || "EUR";
  const fiatAmount = document.getElementById("fiatAmountInput").value || "10";

  const d = await apiPost("/api/checkout/create", {
    merchantName,
    itemTitle,
    fiatCurrency,
    fiatAmount,
  });
  if (!d.ok) return toast(d.error || "Could not create bill.");
  renderSessionReceipt(d.session);
  await refreshTokenQuote(selectedMint);
}

function renderTokenPills() {
  const container = document.getElementById("tokenPills");
  container.innerHTML = curatedTokens
    .map(
      (t) => `
    <button class="tok-btn ${t.mint === selectedMint ? "active" : ""}" onclick="selectToken('${esc(t.mint)}')">
      ${esc(t.symbol)}
    </button>`
    )
    .join("");
}

async function selectToken(mint) {
  selectedMint = mint;
  renderTokenPills();
  await refreshTokenQuote(mint);
}

async function quoteCustomMint() {
  const mint = document.getElementById("customMintInput").value.trim();
  if (!mint) return toast("Paste a Solana SPL Mint address first.");
  selectedMint = mint;
  renderTokenPills();
  await refreshTokenQuote(mint);
}

async function refreshTokenQuote(mintAddress) {
  if (!currentSession) return;
  const d = await apiPost("/api/checkout/quote-token", {
    mintAddress,
    settledUsdc: currentSession.conversion.settledUsdc,
    checkOnChainMint: true,
  });

  if (!d.ok) {
    toast(d.error || "Quote failed.");
    return;
  }

  const q = d.quote;
  const sec = d.mintSecurity;
  document.getElementById("customerPayBig").textContent = `${q.requiredTokenAmount} ${q.token.symbol}`;
  document.getElementById("tokenUnitPrice").textContent =
    `1 ${q.token.symbol} = $${q.token.priceUsd < 0.01 ? q.token.priceUsd.toFixed(7) : q.token.priceUsd.toFixed(4)}`;
  document.getElementById("poolDepthInfo").textContent =
    q.token.symbol === "USDC"
      ? "Direct Circle USDC"
      : `Pool TVL: $${Math.round(q.token.reserveUsd).toLocaleString()} · Impact ~${q.estimatedPriceImpactPct}%`;

  const banner = document.getElementById("safetyBanner");
  banner.className = `safety-banner safety-${q.safetyTier}`;
  const icon = q.safetyTier === "READY_GREEN" ? "✅" : q.safetyTier === "CAUTION_AMBER" ? "⚠️" : "🛑";
  document.getElementById("safetyHeadline").textContent = `${icon} ${q.headline}`;
  document.getElementById("safetyAdvice").textContent = q.plainEnglishAdvice;

  if (sec) {
    const freezeText = sec.freezeAuthorityActive ? "Freeze Authority: ACTIVE" : "Freeze Authority: Revoked (Safe)";
    document.getElementById("mintSecurityLine").textContent =
      `Solana Mainnet Slot #${sec.slot.toLocaleString()} · Decimals: ${sec.decimals} · ${freezeText}`;
  } else {
    document.getElementById("mintSecurityLine").textContent = "";
  }

  const payBtn = document.getElementById("payNowBtn");
  payBtn.disabled = q.safetyTier === "BLOCKED_RED";
  payBtn.textContent =
    q.safetyTier === "BLOCKED_RED"
      ? "🛑 Payment Blocked for Your Protection — Choose Another Token"
      : `✨ Pay ~${q.requiredTokenAmount} ${q.token.symbol} → Merchant Gets ${q.settledUsdc.toFixed(2)} USDC`;
}

async function scanWalletBalances() {
  const addr = document.getElementById("scanWalletInput").value.trim() || connectedPubkey;
  if (!addr) return toast("Enter a Solana wallet address or connect Phantom/Solflare.");
  const r = await fetch(`/api/wallet/holdings?address=${encodeURIComponent(addr)}`);
  const d = await r.json();
  if (!d.ok) return toast(d.error || "Scan failed.");

  const items = d.walletData.holdings || [];
  const bar = document.getElementById("walletHoldingsBar");
  bar.innerHTML = items.length
    ? "On-chain balances found: " +
      items
        .slice(0, 6)
        .map(
          (h) =>
            `<button class="btn" style="padding:3px 8px; font-size:11px; margin:2px;" onclick="selectToken('${esc(h.mint)}')">${h.uiAmount.toFixed(3)} (${esc(h.mint.slice(0, 4))}..)</button>`
        )
        .join(" ")
    : "No positive SPL balances found on this address.";
}

async function connectSolanaWallet() {
  const provider = window.solana || window.phantom?.solana || window.solflare;
  if (!provider) {
    toast("No Phantom/Solflare extension detected — using interactive Solana Action preview mode!");
    return;
  }
  try {
    const resp = await provider.connect();
    connectedPubkey = resp.publicKey.toString();
    document.getElementById("connectWalletBtn").textContent =
      `🟢 ${connectedPubkey.slice(0, 4)}...${connectedPubkey.slice(-4)}`;
    document.getElementById("scanWalletInput").value = connectedPubkey;
    toast(`Connected wallet ${connectedPubkey.slice(0, 6)}...`);
    await scanWalletBalances();
  } catch (err) {
    toast(err.message || "Wallet connection cancelled.");
  }
}

async function executeBlinkPayment() {
  if (!currentSession) return;
  const payer = connectedPubkey || DEMO_BUYER_PUBKEY;
  const actionUrl = `${currentSession.actionPath}?mint=${encodeURIComponent(selectedMint)}`;
  const d = await apiPost(actionUrl, { account: payer });

  const drawer = document.getElementById("txOutputDrawer");
  drawer.style.display = "block";
  if (!d.transaction) {
    drawer.textContent = JSON.stringify(d, null, 2);
    return toast(d.message || "Could not build Solana Action transaction.");
  }

  drawer.textContent =
    `// Solana Actions v2.1.3 Unsigned Transaction Built (Live Mainnet Blockhash)\n` +
    JSON.stringify(
      {
        message: d.message,
        actionEndpoint: window.location.origin + actionUrl,
        payerAccount: payer,
        base64WireLength: d.transaction.length,
        transactionBase64Preview: d.transaction.slice(0, 96) + "...",
      },
      null,
      2
    );
  toast("✅ Built live Solana Action v2.1.3 transaction!");
}

function copyBlinkUrl() {
  if (!currentSession) return;
  const full = `${window.location.origin}${currentSession.actionPath}`;
  navigator.clipboard?.writeText(full);
  toast("Copied Solana Action / Blink endpoint URL!");
}

function copySolanaPayUri() {
  if (!currentSession) return;
  navigator.clipboard?.writeText(currentSession.solanaPayUri);
  toast("Copied Solana Pay URI!");
}

async function initApp() {
  const r = await fetch("/api/bootstrap");
  const d = await r.json();
  if (!d.ok) return;

  curatedTokens = d.curatedTokens || [];
  const sel = document.getElementById("fiatSelect");
  sel.innerHTML = Object.values(d.fiats)
    .map((f) => `<option value="${esc(f.code)}" ${f.code === "EUR" ? "selected" : ""}>${f.flag} ${esc(f.code)} (${esc(f.symbol)})</option>`)
    .join("");

  renderTokenPills();
  renderSessionReceipt(d.activeSession);
  await refreshTokenQuote(selectedMint);
}

window.addEventListener("DOMContentLoaded", initApp);
