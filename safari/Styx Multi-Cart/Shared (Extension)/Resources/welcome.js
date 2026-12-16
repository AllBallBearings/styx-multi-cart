/**
 * welcome.js — first-run / toolbar-fallback extension page.
 *
 * Keeps the welcome surface deliberately small: localize the copy and point
 * the primary action at the Amazon storefront that matches the browser UI
 * language. No storage, analytics, or new permissions.
 */

(function () {
  "use strict";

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

  function init() {
    let uiLanguage = "";
    try {
      uiLanguage = chrome.i18n.getUILanguage();
    } catch (_e) {
      uiLanguage = navigator.language || "";
    }
    if (uiLanguage) document.documentElement.lang = uiLanguage;

    document.title = t("manifest_name");
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.getAttribute("data-i18n"));
    });

    const openCart = document.getElementById("welcome-open-cart");
    if (openCart) openCart.href = amazonCartUrl(uiLanguage);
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
