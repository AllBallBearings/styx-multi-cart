import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const popupHtml = read("popup.html");
const popupJs = read("popup.js");
const observerSrc = read("observer.js");
const en = JSON.parse(read("_locales/en/messages.json"));

describe("paywall rewrite (#44)", () => {
  it("puts recommended Lifetime before Annual in the popup", () => {
    const lifetime = popupHtml.indexOf('data-plan="lifetime"');
    const annual = popupHtml.indexOf('data-plan="annual"');
    expect(lifetime).toBeGreaterThan(-1);
    expect(annual).toBeGreaterThan(lifetime);
    expect(popupHtml).toContain("popup_paywall_recommended");
    expect(popupHtml).toContain("popup_paywall_lifetimeSub");
    expect(popupHtml).toContain("popup_paywall_annualSub");
    // Promo entry is demoted below the plan actions.
    expect(popupHtml.indexOf("mc-paywall-promo")).toBeGreaterThan(annual);
  });

  it("uses the same Lifetime-first hierarchy on both on-page surfaces", () => {
    // One shared markup builder feeds the picker and wishlist overlays.
    expect(observerSrc).toContain("function upgradePlanHtml");
    expect(observerSrc.match(/upgradePlanHtml\(/g).length).toBeGreaterThanOrEqual(3);
    const lifetime = observerSrc.indexOf('data-styx-plan="lifetime"');
    const annual = observerSrc.indexOf('data-styx-plan="annual"');
    expect(lifetime).toBeGreaterThan(-1);
    expect(annual).toBeGreaterThan(lifetime);
  });

  it("keeps ExtensionPay plan IDs unchanged", () => {
    expect(popupHtml).toContain('data-plan="annual"');
    expect(popupHtml).toContain('data-plan="lifetime"');
    expect(observerSrc).toContain('data-styx-plan="annual"');
    expect(observerSrc).toContain('data-styx-plan="lifetime"');
  });

  it("shows locked cart names with a count fallback", () => {
    expect(popupJs).toContain("function lockedCartNames");
    expect(popupJs).toContain("popup_paywall_limitSubLocked");
    expect(popupJs).toContain("popup_paywall_renewSubLocked");
    expect(popupJs).toContain("popup_paywall_limitSubCount");
    expect(popupJs).toContain("popup_paywall_andMore");
    expect(observerSrc).toContain("function formatLockedCartNames");
    expect(observerSrc).toContain("observer_upgrade_premiumCartSubLocked");
    // Long names are truncated and observer names are escaped for innerHTML.
    expect(popupJs).toContain("slice(0, 47)");
    expect(observerSrc).toContain("escapeHtml(name)");
  });

  it("sells concrete actions, with cancel-anytime only on Annual", () => {
    expect(en.popup_paywall_feature_everyList.message).toContain("every Amazon list");
    expect(en.popup_paywall_feature_addRightCart.message).toContain("right cart");
    expect(en.popup_paywall_feature_sendAnyCart.message).toContain("Send any cart");
    expect(en.popup_paywall_annualSub.message).toContain("Cancel anytime");
    expect(en.popup_paywall_lifetimeSub.message).not.toContain("Cancel");
    for (const key of Object.keys(en)) {
      if (key.includes("feature")) {
        expect(en[key].message.toLowerCase()).not.toContain("cancel anytime");
        expect(en[key].message.toLowerCase()).not.toContain("full editing");
      }
    }
    expect(en.popup_paywall_trustNote.message).toContain("stay in your Amazon account");
    expect(en.popup_paywall_trustNote.message).toContain("remain free");
  });

  it("has every paywall string in every locale", () => {
    const keys = Object.keys(en).filter(
      (k) => k.startsWith("popup_paywall_") || k.startsWith("observer_upgrade_"),
    );
    const locales = fs
      .readdirSync(path.join(ROOT, "_locales"), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
    for (const locale of locales) {
      const messages = JSON.parse(read(path.join("_locales", locale, "messages.json")));
      for (const key of keys) {
        expect(messages[key]?.message, `${locale}:${key}`).toBeTruthy();
      }
      // Chrome's i18n parser treats unescaped $1-$9 as placeholders, turning
      // "$9.99 / yr" into ".99 / yr" and "$19.99 once" into "9.99 once".
      for (const priceKey of ["popup_paywall_annualPrice", "popup_paywall_lifetimePrice"]) {
        const msg = messages[priceKey].message;
        expect(msg, `${locale}:${priceKey}`).not.toMatch(/(?<!\$)\$\d/);
      }
    }
  });
});
