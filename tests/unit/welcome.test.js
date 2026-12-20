import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const backgroundSrc = read("src/background/index.js");
const backgroundBundle = read("background.js");
const welcomeHtml = read("welcome.html");
const welcomeCss = read("welcome.css");
const welcomeJs = read("welcome.js");
const observerSrc = read("observer.js");

describe("install welcome (#43)", () => {
  it("opens the welcome page only on fresh install", () => {
    for (const src of [backgroundSrc, backgroundBundle]) {
      expect(src).toContain("chrome.runtime.onInstalled");
      expect(src).toContain('details.reason === "install"');
      expect(src).toContain('openWelcomePage("install")');
    }
  });

  it("falls back to the welcome page when the toolbar has no receiver", () => {
    expect(backgroundSrc).toContain("chrome.action.onClicked");
    expect(backgroundSrc).toContain("MC_TOGGLE_FLOATING");
    expect(backgroundSrc).toContain("chrome.runtime.lastError");
    expect(backgroundSrc).toContain('openWelcomePage("toolbar")');
    expect(backgroundBundle).toContain("welcome.html?source=");
    expect(observerSrc).toContain("sendResponse({ ok: true })");
  });

  it("ships a localized, keyboard-friendly welcome page", () => {
    for (const key of [
      "welcome_title",
      "welcome_intro",
      "welcome_step_pin",
      "welcome_openCart",
      "welcome_seeHow",
    ]) {
      expect(welcomeHtml).toContain(`data-i18n="${key}"`);
    }
    expect(welcomeHtml).toContain('id="welcome-open-cart"');
    expect(welcomeHtml).toContain('id="welcome-show-guide"');
    expect(welcomeHtml).not.toContain("allballbearings.github.io");
    expect(welcomeCss).toContain("prefers-color-scheme: dark");
    expect(welcomeCss).toContain(":focus-visible");
    expect(welcomeJs).toContain("chrome.i18n.getUILanguage");
    expect(welcomeJs).toContain("styx.onboarding.v1");
    expect(welcomeJs).toContain("amazon.co.uk");
    expect(welcomeJs).toContain("amazon.co.jp");
  });

  it("includes the welcome files in Chrome and Safari packaging", () => {
    for (const script of ["scripts/build-zip.sh", "scripts/sync-safari-resources.sh"]) {
      const src = read(script);
      expect(src).toContain("welcome.html");
      expect(src).toContain("welcome.css");
      expect(src).toContain("welcome.js");
    }
    const safariResources = path.join(
      ROOT,
      "safari",
      "Styx Multi-Cart",
      "Shared (Extension)",
      "Resources",
    );
    for (const file of ["welcome.html", "welcome.css", "welcome.js"]) {
      expect(fs.existsSync(path.join(safariResources, file))).toBe(true);
    }
  });

  it("labels the guide dismiss action as Skip guide in every locale", () => {
    expect(observerSrc).toContain('t("observer_guideSkip")');
    const locales = fs
      .readdirSync(path.join(ROOT, "_locales"), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
    for (const locale of locales) {
      const messages = JSON.parse(read(path.join("_locales", locale, "messages.json")));
      expect(messages.observer_guideSkip?.message, locale).toBeTruthy();
      expect(messages.welcome_title?.message, locale).toBeTruthy();
      expect(messages.welcome_openCart?.message, locale).toBeTruthy();
    }
  });
});
