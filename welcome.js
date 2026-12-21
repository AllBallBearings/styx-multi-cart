/**
 * welcome.js — lightweight first-run / toolbar-fallback bridge to Amazon.
 *
 * Localizes the copy, points the primary action at the Amazon storefront that
 * matches the browser UI language, and (for returning users who have already
 * dismissed the in-extension guide) offers a button to replay that guide on
 * Amazon. No analytics or new permissions.
 */

(function () {
  "use strict";

  const GUIDE_SEEN_KEY = "styx.onboarding.v1";

  function t(key) {
    try {
      return chrome.i18n.getMessage(key) || key;
    } catch (_e) {
      return key;
    }
  }

  const AMAZON_HOST_BY_UI_LANGUAGE = {
    "en-au": "www.amazon.com.au",
    "en-ca": "www.amazon.ca",
    "en-gb": "www.amazon.co.uk",
    de: "www.amazon.de",
    es: "www.amazon.es",
    "es-419": "www.amazon.com.mx",
    fr: "www.amazon.fr",
    it: "www.amazon.it",
    ja: "www.amazon.co.jp",
    "pt-br": "www.amazon.com.br",
  };

  function amazonCartUrl(uiLanguage) {
    const normalized = String(uiLanguage || "")
      .trim()
      .toLowerCase()
      .replace(/_/g, "-");
    const host =
      AMAZON_HOST_BY_UI_LANGUAGE[normalized] ||
      AMAZON_HOST_BY_UI_LANGUAGE[normalized.split("-")[0]] ||
      "www.amazon.com";
    return `https://${host}/gp/cart/view.html`;
  }

  async function hasSeenGuide() {
    try {
      const got = await chrome.storage.local.get(GUIDE_SEEN_KEY);
      const state = got && got[GUIDE_SEEN_KEY];
      return !!(state && typeof state === "object" && state.seenAt);
    } catch (_e) {
      return false;
    }
  }

  function init() {
    let uiLanguage = "";
    try {
      uiLanguage = chrome.i18n.getUILanguage();
    } catch (_e) {
      uiLanguage = navigator.language || "";
    }
    if (uiLanguage) document.documentElement.lang = uiLanguage;

    document.title = t("manifest_actionTitle");
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.getAttribute("data-i18n"));
    });

    const cartUrl = amazonCartUrl(uiLanguage);
    const openCart = document.getElementById("welcome-open-cart");
    if (openCart) openCart.href = cartUrl;

    const showGuide = document.getElementById("welcome-show-guide");
    if (showGuide) {
      hasSeenGuide().then((seen) => {
        if (seen) showGuide.hidden = false;
      });
      showGuide.addEventListener("click", async () => {
        try {
          await chrome.storage.local.remove(GUIDE_SEEN_KEY);
        } catch (_e) {
          /* ignore */
        }
        window.location.href = cartUrl;
      });
    }
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { amazonCartUrl };
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
    } else {
      init();
    }
  }
})();
