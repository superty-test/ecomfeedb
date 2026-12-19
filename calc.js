/* EcomFeeDB - Client-side calculation engine & theme helper (zero cookies, zero tracking) */
(function () {
  "use strict";

  // --- Theme toggle (persists preference in localStorage only) ---
  var THEME_KEY = "ecomfeedb_theme";
  function applyTheme(t) {
    if (t === "dark" || t === "light") {
      document.documentElement.setAttribute("data-theme", t);
    }
    var btn = document.getElementById("theme-toggle");
    if (btn) {
      btn.textContent = t === "dark" ? "Light Mode" : "Dark Mode";
      btn.setAttribute("aria-label", t === "dark" ? "Switch to light mode" : "Switch to dark mode");
    }
  }
  var savedTheme = null;
  try { savedTheme = localStorage.getItem(THEME_KEY); } catch (e) {}
  if (!savedTheme) {
    savedTheme = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  applyTheme(savedTheme);

  document.addEventListener("DOMContentLoaded", function () {
    var themeBtn = document.getElementById("theme-toggle");
    if (themeBtn) {
      applyTheme(document.documentElement.getAttribute("data-theme") || "light");
      themeBtn.addEventListener("click", function () {
        var cur = document.documentElement.getAttribute("data-theme") || "light";
        var next = cur === "dark" ? "light" : "dark";
        applyTheme(next);
        try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
      });
    }

    initCalculator();
    initHubFilters();
  });

  function num(id) {
    var el = document.getElementById(id);
    if (!el) return 0;
    var v = parseFloat(el.value);
    return isFinite(v) && v >= 0 ? v : 0;
  }

  function checked(id) {
    var el = document.getElementById(id);
    return !!(el && el.checked);
  }

  function formatMoney(value, cfg) {
    var decimals = typeof cfg.decimals === "number" ? cfg.decimals : 2;
    var sign = value < 0 ? "-" : "";
    var abs = Math.abs(value);
    var formatted = abs.toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
    return sign + cfg.symbol + formatted;
  }

  function formatPct(value) {
    if (!isFinite(value)) return "0.0%";
    return value.toFixed(1) + "%";
  }

  function showToast(msg) {
    var t = document.getElementById("toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(t._timer);
    t._timer = setTimeout(function () { t.classList.remove("show"); }, 2200);
  }

  // --- Calculator computation core ---
  function computeMetrics(cfg, state) {
    var G = state.salePrice + state.shippingCharged;

    // VAT / GST reserve (tax-inclusive extraction model)
    var vatRatio = (state.includeVat && state.vatRate > 0) ? (state.vatRate / (100 + state.vatRate)) : 0;
    var vatReserve = G * vatRatio;

    var txFee = 0;
    var procFee = 0;
    var listingFee = G > 0 ? (cfg.listingFee || 0) : 0;
    var orderFixedFee = G > 0 ? (cfg.orderFixedFee || 0) : 0;
    var regFee = G * ((cfg.regulatoryFeePct || 0) / 100);
    var fulfillTotal = 0;
    var addonFees = 0;
    var addonPct = 0;
    var addonLabel = "";

    // eBay tiered per-order fixed fee (orders <= threshold vs above)
    if (cfg.platform === "ebay" && cfg.ebayLowOrderThreshold && G <= cfg.ebayLowOrderThreshold && G > 0) {
      orderFixedFee = cfg.ebayLowOrderFixed;
    }

    var fbaFuelMult = 1 + ((cfg.fbaFuelSurchargePct || 0) / 100);
    var fbaUnitCost = (cfg.platform === "amazon-fba") ? ((state.fbaFulfillment * fbaFuelMult) + state.fbaStorage) : 0;

    if (G > 0) {
      if (cfg.platform === "gumroad") {
        if (state.gumroadMode === "discover") {
          txFee = G * 0.30;
          procFee = 0;
          listingFee = 0;
          orderFixedFee = 0;
        } else {
          txFee = G * ((cfg.txFeePct || 10) / 100);
          orderFixedFee = cfg.orderFixedFee || 0;
          procFee = G * ((cfg.procFeePct || 0) / 100) + (cfg.procFeeFixed || 0);
        }
      } else if (cfg.platform === "amazon-fba") {
        var rawRef = G * ((cfg.txFeePct || 15) / 100);
        var minRef = cfg.minReferralFee || 0;
        txFee = Math.max(rawRef, minRef);
        procFee = 0;
        fulfillTotal = fbaUnitCost;
      } else {
        txFee = G * ((cfg.txFeePct || 0) / 100);
        procFee = G * ((cfg.procFeePct || 0) / 100) + (cfg.procFeeFixed || 0);
      }
    } else {
      listingFee = 0;
      orderFixedFee = 0;
    }

    // Platform-specific optional toggles / sliders
    if (cfg.platform === "etsy") {
      if (state.etsyOffsiteAds) {
        var offPct = state.etsyOffsiteRate || 15;
        addonPct += offPct;
        addonFees += G * (offPct / 100);
        addonLabel = "Offsite Ads (" + offPct + "%)";
      }
      if (state.etsyCurrencyConv) {
        addonPct += 2.5;
        addonFees += G * 0.025;
        addonLabel = addonLabel ? (addonLabel + " + FX") : "Currency Conv. (2.5%)";
      }
    } else if (cfg.platform === "shopify") {
      if (state.shopifyThirdParty && !cfg.thirdPartyBakedIn) {
        addonPct += 2.0;
        addonFees += G * 0.02;
        addonLabel = "3rd-Party Gateway Fee (2.0%)";
      }
    } else if (cfg.platform === "tiktok-shop") {
      if (state.tiktokAffiliatePct > 0) {
        addonPct += state.tiktokAffiliatePct;
        addonFees += G * (state.tiktokAffiliatePct / 100);
        addonLabel = "Creator Affiliate (" + state.tiktokAffiliatePct.toFixed(1) + "%)";
      }
    } else if (cfg.platform === "ebay") {
      if (state.ebayPromotedPct > 0) {
        addonPct += state.ebayPromotedPct;
        addonFees += G * (state.ebayPromotedPct / 100);
        addonLabel = "Promoted Listing (" + state.ebayPromotedPct.toFixed(1) + "%)";
      }
      if (state.ebayInternational) {
        var intlPct = cfg.ebayIntlPct || 1.65;
        addonPct += intlPct;
        addonFees += G * (intlPct / 100);
        addonLabel = addonLabel ? (addonLabel + " + Intl") : ("International Fee (" + intlPct + "%)");
      }
    }

    var totalMarketplaceFees = txFee + listingFee + orderFixedFee + regFee + fulfillTotal + addonFees;
    var combinedFees = totalMarketplaceFees + procFee;
    var refundReserve = G * (state.refundRate / 100);
    var totalProductCosts = state.cogs + state.shippingCost;

    var netProfit = G - vatReserve - combinedFees - totalProductCosts - state.adSpend - refundReserve;
    var netMarginPct = G > 0 ? (netProfit / G) * 100 : 0;

    // Variable percentage of G for exact Break-Even solver
    var txPctEffective = (cfg.platform === "gumroad" && state.gumroadMode === "discover") ? 30 : (cfg.txFeePct || 0);
    var procPctEffective = (cfg.platform === "gumroad" && state.gumroadMode === "discover") ? 0 : (cfg.procFeePct || 0);
    var fixedProcEffective = (cfg.platform === "gumroad" && state.gumroadMode === "discover") ? 0 : (cfg.procFeeFixed || 0);
    var fixedListingEffective = (cfg.platform === "gumroad" && state.gumroadMode === "discover") ? 0 : (cfg.listingFee || 0);
    var fixedOrderEffective = (cfg.platform === "gumroad" && state.gumroadMode === "discover") ? 0 : (cfg.orderFixedFee || 0);

    var varRatio = vatRatio + ((txPctEffective + procPctEffective + (cfg.regulatoryFeePct || 0) + addonPct + state.refundRate) / 100);
    var fixedCosts = fixedListingEffective + fixedOrderEffective + fixedProcEffective + fbaUnitCost + totalProductCosts + state.adSpend;

    var breakEvenGross = (varRatio < 0.995) ? (fixedCosts / (1 - varRatio)) : Infinity;
    // Refine Amazon min referral fee floor if needed
    if (cfg.platform === "amazon-fba" && cfg.minReferralFee && isFinite(breakEvenGross)) {
      if (breakEvenGross * ((cfg.txFeePct || 15) / 100) < cfg.minReferralFee) {
        var varNoRef = varRatio - ((cfg.txFeePct || 15) / 100);
        if (varNoRef < 0.995) {
          breakEvenGross = (fixedCosts + cfg.minReferralFee) / (1 - varNoRef);
        }
      }
    }
    // Refine eBay low-order tiered per-order fixed fee (<= threshold)
    if (cfg.platform === "ebay" && cfg.ebayLowOrderThreshold && isFinite(breakEvenGross) && varRatio < 0.995) {
      var fixedCostsLow = fixedCosts - fixedOrderEffective + (cfg.ebayLowOrderFixed || 0);
      var breakEvenGrossLow = fixedCostsLow / (1 - varRatio);
      if (breakEvenGrossLow <= cfg.ebayLowOrderThreshold) {
        breakEvenGross = breakEvenGrossLow;
      }
    }
    var breakEvenItemPrice = isFinite(breakEvenGross) ? Math.max(0, breakEvenGross - state.shippingCharged) : Infinity;

    var maxCPA = netProfit + state.adSpend;
    var bepRoas = (maxCPA > 0 && G > 0) ? (G / maxCPA) : Infinity;

    return {
      gross: G,
      vatReserve: vatReserve,
      txFee: txFee,
      procFee: procFee,
      listingFee: listingFee,
      orderFixedFee: orderFixedFee,
      regFee: regFee,
      fulfillTotal: fulfillTotal,
      addonFees: addonFees,
      addonLabel: addonLabel,
      totalMarketplaceFees: totalMarketplaceFees,
      combinedFees: combinedFees,
      refundReserve: refundReserve,
      totalProductCosts: totalProductCosts,
      adSpend: state.adSpend,
      netProfit: netProfit,
      netMarginPct: netMarginPct,
      breakEvenGross: breakEvenGross,
      breakEvenItemPrice: breakEvenItemPrice,
      maxCPA: maxCPA,
      bepRoas: bepRoas
    };
  }

  function renderSvgBar(m, cfg) {
    var svg = document.getElementById("breakdown-svg");
    if (!svg) return;
    var base = m.gross > 0 ? m.gross : 1;
    var profitPos = Math.max(0, m.netProfit);
    var denom = Math.max(base, m.totalProductCosts + m.combinedFees + m.vatReserve + (m.adSpend + m.refundReserve) + profitPos);
    var segments = [
      { key: "cost", val: m.totalProductCosts, color: "var(--cost)" },
      { key: "fee", val: m.combinedFees, color: "var(--fee)" },
      { key: "tax", val: m.vatReserve, color: "var(--tax)" },
      { key: "ad", val: m.adSpend + m.refundReserve, color: "var(--ad)" },
      { key: "profit", val: profitPos, color: "var(--profit)" }
    ];
    var x = 0;
    var widthTotal = 1000;
    var html = "";
    segments.forEach(function (seg) {
      if (seg.val <= 0) return;
      var w = (seg.val / denom) * widthTotal;
      html += '<rect x="' + x.toFixed(1) + '" y="0" width="' + w.toFixed(1) + '" height="28" fill="' + seg.color + '"></rect>';
      x += w;
    });
    if (!html) {
      html = '<rect x="0" y="0" width="1000" height="28" fill="var(--surface-3)"></rect>';
    }
    svg.innerHTML = html;

    var setText = function (id, val) {
      var el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    var pct = function (v) { return m.gross > 0 ? " (" + (v / m.gross * 100).toFixed(1) + "%)" : ""; };
    setText("leg-cost", formatMoney(m.totalProductCosts, cfg) + pct(m.totalProductCosts));
    setText("leg-fee", formatMoney(m.combinedFees, cfg) + pct(m.combinedFees));
    setText("leg-tax", formatMoney(m.vatReserve, cfg) + pct(m.vatReserve));
    setText("leg-ad", formatMoney(m.adSpend + m.refundReserve, cfg) + pct(m.adSpend + m.refundReserve));
    setText("leg-profit", formatMoney(m.netProfit, cfg) + pct(m.netProfit));
  }

  function initCalculator() {
    var cfgEl = document.getElementById("fee-config");
    if (!cfgEl) return;
    var cfg;
    try {
      cfg = JSON.parse(cfgEl.textContent);
    } catch (e) {
      console.error("Invalid fee config JSON", e);
      return;
    }

    var form = document.getElementById("calc-form");
    if (!form) return;

    function getState() {
      var gumroadRadio = document.querySelector('input[name="gumroadMode"]:checked');
      return {
        salePrice: num("in-sale-price"),
        shippingCharged: num("in-shipping-charged"),
        cogs: num("in-cogs"),
        shippingCost: num("in-shipping-cost"),
        adSpend: num("in-ad-spend"),
        refundRate: num("in-refund-rate"),
        includeVat: checked("in-vat-toggle"),
        vatRate: num("in-vat-rate"),
        etsyOffsiteAds: checked("in-etsy-offsite"),
        etsyOffsiteRate: (function () {
          var sel = document.getElementById("in-etsy-offsite-rate");
          return sel ? parseFloat(sel.value) || 15 : 15;
        })(),
        etsyCurrencyConv: checked("in-etsy-fx"),
        shopifyThirdParty: checked("in-shopify-3p"),
        fbaFulfillment: num("in-fba-fulfill"),
        fbaStorage: num("in-fba-storage"),
        tiktokAffiliatePct: num("in-tiktok-affiliate"),
        ebayPromotedPct: num("in-ebay-promoted"),
        ebayInternational: checked("in-ebay-intl"),
        gumroadMode: gumroadRadio ? gumroadRadio.value : "direct"
      };
    }

    function update() {
      var state = getState();
      var m = computeMetrics(cfg, state);

      var vatWrap = document.getElementById("vat-rate-wrap");
      if (vatWrap) vatWrap.style.opacity = state.includeVat ? "1" : "0.5";

      var offWrap = document.getElementById("etsy-offsite-rate-wrap");
      if (offWrap) offWrap.style.display = state.etsyOffsiteAds ? "block" : "none";

      var hero = document.getElementById("kpi-hero");
      if (hero) {
        if (m.netProfit < 0) hero.classList.add("is-loss");
        else hero.classList.remove("is-loss");
      }

      var set = function (id, txt) {
        var el = document.getElementById(id);
        if (el) el.textContent = txt;
      };

      set("kpi-net-profit", formatMoney(m.netProfit, cfg));
      set("kpi-net-margin", formatPct(m.netMarginPct));
      set("kpi-mkt-fees", formatMoney(m.totalMarketplaceFees, cfg));
      set("kpi-proc-fees", formatMoney(m.procFee, cfg));
      set("kpi-vat-reserve", formatMoney(m.vatReserve, cfg));
      set("kpi-bep-price", isFinite(m.breakEvenItemPrice) ? formatMoney(m.breakEvenItemPrice, cfg) : "N/A");
      set("kpi-bep-roas", isFinite(m.bepRoas) ? (m.bepRoas.toFixed(2) + "x") : "N/A");
      set("kpi-max-cpa", formatMoney(m.maxCPA, cfg));

      // Ledger rows (avoid negative zero display like -$0.00 / -₩0)
      var formatNeg = function (v) {
        return v > 0 ? ("-" + formatMoney(v, cfg)) : formatMoney(0, cfg);
      };
      set("led-gross", formatMoney(m.gross, cfg));
      set("led-vat", formatNeg(m.vatReserve));
      set("led-tx", formatNeg(m.txFee));
      set("led-listing", formatNeg(m.listingFee + m.orderFixedFee));
      set("led-reg", formatNeg(m.regFee));
      set("led-fulfill", formatNeg(m.fulfillTotal));
      set("led-addon", formatNeg(m.addonFees));
      set("led-addon-lbl", m.addonLabel || "Optional Add-on Fees");
      set("led-proc", formatNeg(m.procFee));
      set("led-cogs", formatNeg(m.totalProductCosts));
      set("led-ad", formatNeg(m.adSpend));
      set("led-refund", formatNeg(m.refundReserve));
      set("led-net", formatMoney(m.netProfit, cfg));

      var netCell = document.getElementById("led-net");
      if (netCell) {
        netCell.classList.toggle("text-neg", m.netProfit < 0);
        netCell.classList.toggle("text-pos", m.netProfit >= 0);
      }

      // Shopify monthly plan break-even helper
      if (cfg.platform === "shopify" && cfg.monthlyPlanFee) {
        var ordersNeeded = m.netProfit > 0 ? Math.ceil(cfg.monthlyPlanFee / m.netProfit) : null;
        set(
          "shopify-plan-be",
          ordersNeeded
            ? (ordersNeeded + " orders/mo to cover " + formatMoney(cfg.monthlyPlanFee, cfg) + " Basic plan fee")
            : "Increase price or lower costs to cover the " + formatMoney(cfg.monthlyPlanFee, cfg) + "/mo Basic plan fee"
        );
      }

      renderSvgBar(m, cfg);
      window.__ecomFeeDbLast = { cfg: cfg, state: state, metrics: m };
    }

    form.addEventListener("input", update);
    form.addEventListener("change", update);

    var resetBtn = document.getElementById("btn-reset");
    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        form.reset();
        update();
        showToast("Reset to 2026 defaults");
      });
    }

    var copyBtn = document.getElementById("btn-copy");
    if (copyBtn) {
      copyBtn.addEventListener("click", function () {
        var last = window.__ecomFeeDbLast;
        if (!last) return;
        var m = last.metrics;
        var lines = [
          cfg.pageTitle + " (EcomFeeDB - Dec 2026)",
          "Gross Order: " + formatMoney(m.gross, cfg),
          "Marketplace Fees: " + formatMoney(m.totalMarketplaceFees, cfg),
          "Payment Processing: " + formatMoney(m.procFee, cfg),
          "VAT/GST Reserve: " + formatMoney(m.vatReserve, cfg),
          "Product & Shipping Cost: " + formatMoney(m.totalProductCosts, cfg),
          "Ad Spend + Refund Reserve: " + formatMoney(m.adSpend + m.refundReserve, cfg),
          "Net Profit: " + formatMoney(m.netProfit, cfg) + " (" + formatPct(m.netMarginPct) + ")",
          "Break-Even Item Price: " + (isFinite(m.breakEvenItemPrice) ? formatMoney(m.breakEvenItemPrice, cfg) : "N/A"),
          "Break-Even ROAS: " + (isFinite(m.bepRoas) ? m.bepRoas.toFixed(2) + "x" : "N/A"),
          "Max Allowable CPA: " + formatMoney(m.maxCPA, cfg)
        ].join("\n");
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(lines).then(function () {
            showToast("Profit breakdown copied");
          }).catch(function () {
            showToast("Copy unavailable in this browser");
          });
        } else {
          showToast("Copy unavailable in this browser");
        }
      });
    }

    // Export deterministic solver for sanity checks
    window.EcomFeeDB = { computeMetrics: computeMetrics };

    update();
  }

  // --- Hub Search & Filter ---
  function initHubFilters() {
    var search = document.getElementById("hub-search");
    var grid = document.getElementById("hub-groups");
    if (!grid) return;

    var activePlatform = "all";
    var activeCountry = "all";

    function applyFilter() {
      var q = search ? search.value.trim().toLowerCase() : "";
      var cards = grid.querySelectorAll(".hub-card");
      var visibleTotal = 0;

      cards.forEach(function (card) {
        var p = card.getAttribute("data-platform") || "";
        var c = card.getAttribute("data-country") || "";
        var text = (card.getAttribute("data-search") || "").toLowerCase();
        var matchP = activePlatform === "all" || p === activePlatform;
        var matchC = activeCountry === "all" || c === activeCountry;
        var matchQ = !q || text.indexOf(q) !== -1;
        var show = matchP && matchC && matchQ;
        card.style.display = show ? "" : "none";
        if (show) visibleTotal++;
      });

      grid.querySelectorAll(".hub-group").forEach(function (grp) {
        var anyVisible = false;
        grp.querySelectorAll(".hub-card").forEach(function (card) {
          if (card.style.display !== "none") anyVisible = true;
        });
        grp.style.display = anyVisible ? "" : "none";
      });

      var countEl = document.getElementById("hub-result-count");
      if (countEl) {
        countEl.textContent = "Showing " + visibleTotal + " of 36 calculators";
      }
      var empty = document.getElementById("hub-empty");
      if (empty) {
        empty.style.display = visibleTotal === 0 ? "block" : "none";
      }
    }

    if (search) search.addEventListener("input", applyFilter);

    document.querySelectorAll("[data-filter-platform]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        document.querySelectorAll("[data-filter-platform]").forEach(function (b) { b.classList.remove("active"); });
        btn.classList.add("active");
        activePlatform = btn.getAttribute("data-filter-platform");
        applyFilter();
      });
    });

    document.querySelectorAll("[data-filter-country]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        document.querySelectorAll("[data-filter-country]").forEach(function (b) { b.classList.remove("active"); });
        btn.classList.add("active");
        activeCountry = btn.getAttribute("data-filter-country");
        applyFilter();
      });
    });
  }
})();
