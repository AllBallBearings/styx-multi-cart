#!/usr/bin/env node
// Renders the #1 Chrome Web Store split-screen hero screenshot (1280x800 PNG, sRGB, opaque).
//
//   node store-assets/_render_hero_screenshot.mjs
//
// Output: store-assets/screenshots/00-hero-comparison.png
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const outPath = path.join(here, "screenshots", "00-hero-comparison.png");

const logoDataUri =
  "data:image/png;base64," +
  fs.readFileSync(path.join(here, "product-logo-512.png")).toString("base64");

const CLEAR_ICON_SVG = `
<svg viewBox="0 0 28 24" width="22" height="19" fill="none" stroke="#ff5c5c" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <g stroke-width="2" transform="rotate(34 10 10)">
    <path d="M2.5 3.5h2.2l2.2 10.1a1.3 1.3 0 0 0 1.28 1.05h7.8a1.3 1.3 0 0 0 1.27-1.02L20.2 7.5H6" />
    <circle cx="9" cy="18" r="1.35" />
    <circle cx="17" cy="18" r="1.35" />
  </g>
  <rect x="21.5" y="6" width="4.5" height="4.5" fill="none" stroke="#ff5c5c" stroke-width="1.6" transform="rotate(-24 23.75 8.25)" />
  <rect x="22.5" y="11.5" width="4.5" height="4.5" fill="none" stroke="#ff5c5c" stroke-width="1.6" transform="rotate(14 24.75 13.75)" />
  <rect x="21.5" y="17" width="4.5" height="4.5" fill="none" stroke="#ff5c5c" stroke-width="1.6" transform="rotate(32 23.75 19.25)" />
</svg>`;

const SAVE_ICON_SVG = `
<svg viewBox="0 0 28 24" width="22" height="19" fill="none" stroke="#ff9900" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M3.4 4.8h5.2l2.15 10h9.45l3.15-7.3" stroke-width="2" />
  <path d="M10.8 14.8h9.4" stroke-width="2" />
  <path d="M15.9 3.4v7.2" stroke-width="2" />
  <path d="m12.9 8.45 3 3 3-3" stroke-width="2" />
  <circle cx="11.5" cy="17.5" r="2.05" fill="#ff9900" stroke="none" />
  <circle cx="20.2" cy="17.5" r="2.05" fill="#ff9900" stroke="none" />
  <circle cx="11.5" cy="17.5" r="0.48" fill="#131a22" stroke="none" />
  <circle cx="20.2" cy="17.5" r="0.48" fill="#131a22" stroke="none" />
  <path d="M6.1 19.8v0.9c0 1 0.8 1.8 1.8 1.8h14.6c1 0 1.8-0.8 1.8-1.8v-0.9" stroke-width="2" />
</svg>`;

const LIST_ICON_SVG = `
<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#1e293b" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M8 6h13M8 12h13M8 18h13" />
  <circle cx="3.5" cy="6" r="1.2" fill="#1e293b" stroke="none" />
  <circle cx="3.5" cy="12" r="1.2" fill="#1e293b" stroke="none" />
  <circle cx="3.5" cy="18" r="1.2" fill="#1e293b" stroke="none" />
</svg>`;

const SEND_ALL_ICON_SVG = `
<svg viewBox="0 0 30 24" width="21" height="18" fill="none" stroke="#111827" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M1 12 H8" />
  <path d="M5.5 9.5 8 12 5.5 14.5" />
  <path d="M10 6 h1.6 c.7 0 1.2 .5 1.35 1.15 L13.4 9" />
  <path d="M13 9 H27 L25 15.4 H15.2 Z" />
  <path d="M14.3 12.2 H25.7" opacity=".85" />
  <circle cx="16.6" cy="18.6" r="1.25" fill="#111827" stroke="none" />
  <circle cx="23.4" cy="18.6" r="1.25" fill="#111827" stroke="none" />
</svg>`;

const CHEVRON_SVG = `
<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="#f59e0b" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M6 3.5 10.5 8 6 12.5" />
</svg>`;

const TRASH_SVG = `<svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="#0f1111" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.2h11M6 4.2V2.7h4v1.5M4.3 4.2l.7 9.2h6l.7-9.2"/><path d="M6.8 6.8v4.2M9.2 6.8v4.2"/></svg>`;

// Clean crisp vector thumbnails for the cluttered single cart on the left
const ITEM_ICONS = {
  headphones: `<svg viewBox="0 0 40 40" width="38" height="38" fill="none"><rect width="40" height="40" rx="8" fill="#fef3c7"/><path d="M11 22v-2a9 9 0 0 1 18 0v2" stroke="#1e293b" stroke-width="2.6" stroke-linecap="round"/><rect x="8.5" y="21" width="5" height="9" rx="2.5" fill="#334155"/><rect x="26.5" y="21" width="5" height="9" rx="2.5" fill="#334155"/></svg>`,
  coffee: `<svg viewBox="0 0 40 40" width="38" height="38" fill="none"><rect width="40" height="40" rx="8" fill="#dcfce7"/><rect x="11" y="13" width="18" height="19" rx="3" fill="#15803d"/><rect x="14" y="9" width="12" height="4" rx="1.5" fill="#166534"/><circle cx="20" cy="22.5" r="4" fill="#bbf7d0"/></svg>`,
  dock: `<svg viewBox="0 0 40 40" width="38" height="38" fill="none"><rect width="40" height="40" rx="8" fill="#dbeafe"/><rect x="8" y="15" width="24" height="10" rx="3" fill="#1d4ed8"/><circle cx="13" cy="20" r="1.4" fill="#93c5fd"/><rect x="17" y="18.7" width="5" height="2.6" rx="1" fill="#e0f2fe"/><rect x="24" y="18.7" width="4" height="2.6" rx="1" fill="#e0f2fe"/></svg>`,
  blocks: `<svg viewBox="0 0 40 40" width="38" height="38" fill="none"><rect width="40" height="40" rx="8" fill="#fce7f3"/><rect x="9" y="21" width="10" height="10" rx="2" fill="#e11d48"/><rect x="21" y="21" width="10" height="10" rx="2" fill="#f59e0b"/><rect x="15" y="10" width="10" height="10" rx="2" fill="#7c3aed"/></svg>`,
  lamp: `<svg viewBox="0 0 40 40" width="38" height="38" fill="none"><rect width="40" height="40" rx="8" fill="#ede9fe"/><path d="M13 18h14l-2.5-8h-9L13 18Z" fill="#6d28d9"/><path d="M20 18v11M15 29h10" stroke="#4c1d95" stroke-width="2.4" stroke-linecap="round"/></svg>`,
  paw: `<svg viewBox="0 0 40 40" width="38" height="38" fill="none"><rect width="40" height="40" rx="8" fill="#ffedd5"/><circle cx="14.5" cy="15.5" r="2.6" fill="#c2410c"/><circle cx="20" cy="13" r="2.6" fill="#c2410c"/><circle cx="25.5" cy="15.5" r="2.6" fill="#c2410c"/><path d="M13.5 24.5c0-3.2 2.9-5.8 6.5-5.8s6.5 2.6 6.5 5.8c0 2.1-1.7 3.5-3.8 3.5h-5.4c-2.1 0-3.8-1.4-3.8-3.5Z" fill="#ea580c"/></svg>`,
};

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1280px;
    height: 800px;
    overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", Arial, sans-serif;
    -webkit-font-smoothing: antialiased;
    color: #0f172a;
    background: #ffffff;
  }

  .canvas {
    position: relative;
    width: 1280px;
    height: 800px;
    display: grid;
    grid-template-columns: 1fr 1fr;
  }

  /* LEFT HALF — BEFORE */
  .side-left {
    position: relative;
    background: linear-gradient(155deg, #fff5f5 0%, #fef2f2 48%, #fee2e2 100%);
    padding: 32px 42px 26px 42px;
    display: flex;
    flex-direction: column;
    border-right: 2px solid #e2e8f0;
    height: 800px;
  }

  /* RIGHT HALF — WITH STYX */
  .side-right {
    position: relative;
    background: linear-gradient(155deg, #fffdf8 0%, #fff8eb 52%, #ffefd2 100%);
    padding: 32px 42px 26px 42px;
    display: flex;
    flex-direction: column;
    height: 800px;
  }

  /* Soft decorative light glows */
  .side-right::before {
    content: "";
    position: absolute;
    top: -80px;
    right: -60px;
    width: 340px;
    height: 340px;
    border-radius: 50%;
    background: radial-gradient(circle, rgba(255, 153, 0, 0.16) 0%, rgba(255, 153, 0, 0) 70%);
    pointer-events: none;
  }

  .side-left::before {
    content: "";
    position: absolute;
    bottom: -90px;
    left: -70px;
    width: 320px;
    height: 320px;
    border-radius: 50%;
    background: radial-gradient(circle, rgba(220, 38, 38, 0.1) 0%, rgba(220, 38, 38, 0) 70%);
    pointer-events: none;
  }

  .eyebrow {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    align-self: flex-start;
    padding: 7px 14px;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    margin-bottom: 14px;
  }

  .eyebrow-before {
    background: #fee2e2;
    color: #b91c1c;
    border: 1.5px solid #fca5a5;
  }

  .eyebrow-after {
    background: #131a22;
    color: #ffffff;
    border: 1.5px solid #1e293b;
    padding: 5px 14px 5px 6px;
    box-shadow: 0 4px 12px rgba(15, 23, 42, 0.12);
  }
  .eyebrow-after img {
    width: 24px;
    height: 24px;
    border-radius: 6px;
    display: block;
  }
  .eyebrow-after span {
    color: #ffb84d;
  }

  .heading {
    font-size: 38px;
    line-height: 1.08;
    font-weight: 900;
    letter-spacing: -0.03em;
    color: #0f172a;
    margin-bottom: 8px;
  }
  .heading .accent-red {
    color: #dc2626;
  }
  .heading .accent-orange {
    color: #d97706;
  }

  .subhead {
    font-size: 17px;
    line-height: 1.35;
    font-weight: 500;
    color: #475569;
    margin-bottom: 22px;
  }

  /* CENTER TRANSFORM BADGE */
  .vs-arrow {
    position: absolute;
    left: 50%;
    top: 52%;
    transform: translate(-50%, -50%);
    width: 64px;
    height: 64px;
    border-radius: 50%;
    background: linear-gradient(135deg, #ff9900 0%, #ea580c 100%);
    border: 5px solid #ffffff;
    box-shadow: 0 10px 26px rgba(234, 88, 12, 0.36);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 20;
  }

  /* LEFT CARD: AUTHENTIC AMAZON SHOPPING CART PAGE */
  .amazon-card {
    background: #eaeded;
    border-radius: 16px;
    border: 1.5px solid #cbd5e1;
    box-shadow: 0 20px 44px rgba(15, 23, 42, 0.12), 0 4px 12px rgba(185, 28, 28, 0.08);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    flex: 1;
  }

  .amz-nav {
    background: #131921;
    color: #ffffff;
    padding: 9px 14px;
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .amz-nav-brand {
    font-size: 14px;
    font-weight: 800;
    letter-spacing: -0.02em;
    color: #ffffff;
    display: flex;
    flex-direction: column;
    line-height: 1;
    flex-shrink: 0;
  }
  .amz-nav-smile {
    margin-top: 1px;
  }
  .amz-search {
    flex: 1;
    height: 26px;
    background: #ffffff;
    border-radius: 5px;
    display: flex;
    align-items: center;
    overflow: hidden;
  }
  .amz-search-all {
    background: #e6e6e6;
    color: #555;
    font-size: 10px;
    font-weight: 600;
    padding: 0 7px;
    height: 100%;
    display: flex;
    align-items: center;
    border-right: 1px solid #cdcdcd;
  }
  .amz-search-text {
    flex: 1;
    padding: 0 8px;
    font-size: 10.5px;
    color: #767676;
  }
  .amz-search-btn {
    width: 30px;
    height: 100%;
    background: #febd69;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .amz-nav-cart {
    display: flex;
    align-items: flex-end;
    gap: 3px;
    flex-shrink: 0;
  }
  .amz-nav-cart-icon {
    position: relative;
    width: 30px;
    height: 24px;
  }
  .amz-nav-cart-num {
    position: absolute;
    top: -1px;
    left: 11px;
    font-size: 10.5px;
    font-weight: 900;
    color: #ff9900;
    line-height: 1;
  }
  .amz-nav-cart-label {
    font-size: 11px;
    font-weight: 800;
    color: #ffffff;
    margin-bottom: 1px;
  }

  .amz-page {
    flex: 1;
    padding: 10px;
    display: grid;
    grid-template-columns: 1fr 158px;
    gap: 10px;
    min-height: 0;
    overflow: hidden;
  }

  .amz-main-col {
    background: #ffffff;
    padding: 11px 12px 0 12px;
    border-radius: 4px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    position: relative;
  }

  .amz-cart-head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    padding-bottom: 6px;
    border-bottom: 1px solid #dddddd;
    margin-bottom: 2px;
  }
  .amz-cart-h1 {
    font-size: 17px;
    font-weight: 500;
    color: #0f1111;
    line-height: 1.15;
  }
  .amz-deselect {
    font-size: 10.5px;
    color: #007185;
    margin-top: 2px;
  }
  .amz-price-col-lbl {
    font-size: 10px;
    color: #565959;
  }

  .amz-rows {
    display: flex;
    flex-direction: column;
    flex: 1;
    overflow: hidden;
  }

  .amz-row {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 8px 0;
    border-bottom: 1px solid #e7e7e7;
  }
  .amz-row-fade {
    opacity: 0.45;
    border-bottom: none;
  }

  .amz-check {
    width: 13px;
    height: 13px;
    border-radius: 3px;
    background: #007185;
    color: #ffffff;
    font-size: 9.5px;
    font-weight: 900;
    display: flex;
    align-items: center;
    justify-content: center;
    margin-top: 16px;
    flex-shrink: 0;
  }

  .amz-thumb {
    width: 46px;
    height: 46px;
    border-radius: 4px;
    background: #f7f8f8;
    border: 1px solid #eeeeee;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    overflow: hidden;
  }

  .amz-details {
    flex: 1;
    min-width: 0;
  }
  .amz-title-line {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 6px;
  }
  .amz-title {
    font-size: 11.5px;
    font-weight: 600;
    color: #0f1111;
    line-height: 1.25;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .amz-price {
    font-size: 12.5px;
    font-weight: 700;
    color: #0f1111;
    flex-shrink: 0;
    white-space: nowrap;
  }
  .amz-price sup {
    font-size: 8.5px;
    font-weight: 700;
    vertical-align: super;
  }

  .amz-status-line {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 2px;
    font-size: 9.5px;
  }
  .amz-instock {
    color: #007600;
    font-weight: 600;
  }
  .amz-prime {
    font-weight: 800;
    font-style: italic;
    color: #00a8e1;
    letter-spacing: -0.02em;
  }
  .amz-prime b {
    color: #ff9900;
    font-style: normal;
  }

  .amz-actions-line {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 5px;
    font-size: 9.5px;
    color: #007185;
  }
  .amz-qty-pill {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    border: 1.8px solid #ffd814;
    border-radius: 999px;
    padding: 1.5px 7px;
    font-size: 10px;
    font-weight: 700;
    color: #0f1111;
    background: #ffffff;
  }
  .amz-sep {
    color: #d5d9d9;
  }

  .tag {
    display: inline-block;
    font-size: 9px;
    font-weight: 800;
    padding: 1.5px 6px;
    border-radius: 4px;
    letter-spacing: 0.01em;
  }
  .tag-gift { background: #fce7f3; color: #be185d; }
  .tag-groc { background: #dcfce7; color: #15803d; }
  .tag-work { background: #dbeafe; color: #1d4ed8; }
  .tag-home { background: #ede9fe; color: #6d28d9; }
  .tag-pets { background: #ffedd5; color: #c2410c; }

  /* RIGHT SIDEBAR INSIDE AMAZON PAGE (BUY BOX) */
  .amz-side-col {
    display: flex;
    flex-direction: column;
    gap: 9px;
  }

  .amz-buybox {
    background: #ffffff;
    border-radius: 4px;
    padding: 11px 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .amz-sub-txt {
    font-size: 11.5px;
    color: #0f1111;
    line-height: 1.3;
  }
  .amz-sub-txt strong {
    font-size: 14px;
    font-weight: 800;
    display: block;
    margin-top: 1px;
  }
  .amz-gift-opt {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 9.5px;
    color: #0f1111;
  }
  .amz-gift-box {
    width: 11px;
    height: 11px;
    border: 1px solid #888c8c;
    border-radius: 2px;
    flex-shrink: 0;
  }
  .amz-checkout-btn {
    background: #ffd814;
    border: 1px solid #fcd200;
    border-radius: 999px;
    padding: 7px 8px;
    text-align: center;
    font-size: 10.5px;
    font-weight: 600;
    color: #0f1111;
    box-shadow: 0 1px 3px rgba(15, 17, 17, 0.12);
  }

  .amz-chaos-box {
    background: #fff5f5;
    border: 1.5px dashed #fca5a5;
    border-radius: 8px;
    padding: 9px 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .amz-chaos-title {
    font-size: 10px;
    font-weight: 800;
    color: #b91c1c;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .amz-chaos-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .amz-chaos-note {
    font-size: 10px;
    line-height: 1.3;
    color: #7f1d1d;
    font-weight: 600;
  }

  .amz-footer-pain {
    background: #fef2f2;
    border-top: 1.5px solid #fecaca;
    padding: 11px 14px;
    display: flex;
    align-items: center;
    gap: 10px;
    color: #991b1b;
    font-size: 13px;
    font-weight: 700;
  }
  .pain-icon {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: #dc2626;
    color: #ffffff;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 900;
    font-size: 13px;
    flex-shrink: 0;
  }

  /* RIGHT CARD: AUTHENTIC STYX LIGHT-MODE PANEL */
  .styx-panel-wrap {
    position: relative;
    flex: 1;
    display: flex;
    flex-direction: column;
  }

  .styx-panel {
    background: #ffffff;
    border-radius: 20px;
    border: 1.5px solid #e7dfd1;
    box-shadow: 0 22px 48px rgba(15, 23, 42, 0.11), 0 4px 14px rgba(245, 158, 11, 0.12);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    flex: 1;
  }

  .styx-header {
    background: #faf7f2;
    border-bottom: 1px solid #ece5d8;
    padding: 14px 20px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .styx-brand {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .styx-brand img {
    width: 38px;
    height: 38px;
    border-radius: 9px;
    box-shadow: 0 2px 6px rgba(15, 23, 42, 0.18);
  }
  .styx-brand-name {
    font-size: 18px;
    font-weight: 800;
    color: #111827;
    letter-spacing: -0.02em;
    line-height: 1.1;
  }
  .styx-brand-tag {
    font-size: 12px;
    color: #6b7280;
    font-weight: 500;
    margin-top: 2px;
  }
  .styx-pill-count {
    background: #efe9dd;
    color: #1f2937;
    font-size: 12.5px;
    font-weight: 700;
    padding: 5px 11px;
    border-radius: 999px;
    border: 1px solid #dfd7c7;
  }

  .styx-section-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: -2px;
  }
  .styx-section-label {
    font-size: 12px;
    font-weight: 800;
    letter-spacing: 0.08em;
    color: #475569;
    text-transform: uppercase;
  }

  .styx-body {
    padding: 15px 20px 18px 20px;
    display: flex;
    flex-direction: column;
    gap: 13px;
    flex: 1;
  }

  .styx-actions {
    display: grid;
    grid-template-columns: 1fr 1.18fr;
    gap: 10px;
  }

  .styx-action-btn {
    background: #131a22;
    color: #ffffff;
    border-radius: 13px;
    padding: 12px 14px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    font-size: 13.5px;
    font-weight: 800;
    line-height: 1.2;
    text-align: center;
    box-shadow: 0 3px 10px rgba(19, 26, 34, 0.16);
  }
  .styx-action-clear {
    border: 1.5px solid #dc2626;
  }
  .styx-action-save {
    border: 1.5px solid #d97706;
  }

  .styx-carts {
    display: flex;
    flex-direction: column;
    gap: 11px;
    flex: 1;
    justify-content: center;
    padding-top: 8px;
  }

  .styx-cart-row {
    position: relative;
    background: #f8f5ee;
    border: 1.5px solid #e4dccd;
    border-radius: 14px;
    padding: 12px 12px 12px 15px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .styx-cart-row.highlight {
    background: #fffaf0;
    border: 2px solid #ff9900;
    box-shadow: 0 6px 16px rgba(255, 153, 0, 0.16);
  }
  .styx-cart-left {
    display: flex;
    align-items: center;
    gap: 9px;
  }
  .styx-cart-title {
    font-size: 16px;
    font-weight: 800;
    color: #111827;
  }
  .styx-cart-count {
    font-size: 13.5px;
    font-weight: 600;
    color: #64748b;
  }
  .styx-cart-right {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .styx-icon-list {
    width: 34px;
    height: 34px;
    border-radius: 9px;
    background: #ffffff;
    border: 1.5px solid #ded7c9;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .styx-icon-send {
    width: 38px;
    height: 34px;
    border-radius: 9px;
    background: #ff9900;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 2px 6px rgba(255, 153, 0, 0.35);
  }

  /* Crisp callout badge pointing to Send All */
  .send-callout {
    position: absolute;
    right: 12px;
    top: -17px;
    background: #131a22;
    color: #ffffff;
    font-size: 11.5px;
    font-weight: 800;
    padding: 4px 11px;
    border-radius: 999px;
    box-shadow: 0 4px 12px rgba(15, 23, 42, 0.24);
    display: inline-flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
  }
  .send-callout::after {
    content: "";
    position: absolute;
    right: 15px;
    bottom: -5px;
    width: 10px;
    height: 10px;
    background: #131a22;
    transform: rotate(45deg);
    border-radius: 1px;
  }
  .send-callout span {
    color: #ffb84d;
  }

  .trust-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 14px;
    padding: 0 4px;
    font-size: 13px;
    font-weight: 700;
    color: #475569;
  }
  .trust-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .trust-check {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: #16a34a;
    color: #ffffff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 11px;
    font-weight: 900;
  }
</style>
</head>
<body>
  <div class="canvas">
    <!-- LEFT: BEFORE -->
    <section class="side-left">
      <div class="eyebrow eyebrow-before">✕ &nbsp;Before</div>
      <h1 class="heading"><span class="accent-red">1 Messy</span><br/>Amazon Cart</h1>
      <p class="subhead">Gifts, groceries, and work items all mixed into one checkout.</p>

      <div class="amazon-card">
        <div class="amz-nav">
          <div class="amz-nav-brand">
            <span>amazon</span>
            <svg class="amz-nav-smile" viewBox="0 0 48 9" width="44" height="8" fill="none">
              <path d="M3 2.5C14 8.5 31 8.5 42 3.2" stroke="#ff9900" stroke-width="2.1" stroke-linecap="round"/>
              <path d="M39 1.6L43.5 3L41 6.8" stroke="#ff9900" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </div>
          <div class="amz-search">
            <span class="amz-search-all">All ▾</span>
            <span class="amz-search-text">Search Amazon</span>
            <span class="amz-search-btn">
              <svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="#131921" stroke-width="2.3" stroke-linecap="round">
                <circle cx="9" cy="9" r="5.5"/><path d="m13.5 13.5 3.5 3.5"/>
              </svg>
            </span>
          </div>
          <div class="amz-nav-cart">
            <div class="amz-nav-cart-icon">
              <span class="amz-nav-cart-num">11</span>
              <svg viewBox="0 0 32 26" width="30" height="24" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M2 7h4l2.8 11.2h14.4l3-8.2H10.5"/>
                <circle cx="11.5" cy="22" r="1.6" fill="#ffffff" stroke="none"/>
                <circle cx="21.5" cy="22" r="1.6" fill="#ffffff" stroke="none"/>
              </svg>
            </div>
            <span class="amz-nav-cart-label">Cart</span>
          </div>
        </div>

        <div class="amz-page">
          <div class="amz-main-col">
            <div class="amz-cart-head">
              <div>
                <div class="amz-cart-h1">Shopping Cart</div>
                <div class="amz-deselect">Deselect all items</div>
              </div>
              <span class="amz-price-col-lbl">Price</span>
            </div>

            <div class="amz-rows">
              <div class="amz-row">
                <span class="amz-check">✓</span>
                <div class="amz-thumb">${ITEM_ICONS.headphones}</div>
                <div class="amz-details">
                  <div class="amz-title-line">
                    <div class="amz-title">Wireless Over-Ear Headphones</div>
                    <div class="amz-price">$169<sup>95</sup></div>
                  </div>
                  <div class="amz-status-line">
                    <span class="amz-instock">In Stock</span>
                    <span class="amz-prime"><b>✓</b>prime</span>
                    <span class="tag tag-gift">Holiday Gift</span>
                  </div>
                  <div class="amz-actions-line">
                    <span class="amz-qty-pill">${TRASH_SVG}<span>1</span><span>+</span></span>
                    <span class="amz-sep">|</span><span>Delete</span>
                    <span class="amz-sep">|</span><span>Save for later</span>
                  </div>
                </div>
              </div>

              <div class="amz-row">
                <span class="amz-check">✓</span>
                <div class="amz-thumb">${ITEM_ICONS.coffee}</div>
                <div class="amz-details">
                  <div class="amz-title-line">
                    <div class="amz-title">Organic Whole Bean Coffee + Pantry</div>
                    <div class="amz-price">$34<sup>99</sup></div>
                  </div>
                  <div class="amz-status-line">
                    <span class="amz-instock">In Stock</span>
                    <span class="amz-prime"><b>✓</b>prime</span>
                    <span class="tag tag-groc">Groceries</span>
                  </div>
                  <div class="amz-actions-line">
                    <span class="amz-qty-pill"><span>−</span><span>2</span><span>+</span></span>
                    <span class="amz-sep">|</span><span>Delete</span>
                    <span class="amz-sep">|</span><span>Save for later</span>
                  </div>
                </div>
              </div>

              <div class="amz-row">
                <span class="amz-check">✓</span>
                <div class="amz-thumb">${ITEM_ICONS.dock}</div>
                <div class="amz-details">
                  <div class="amz-title-line">
                    <div class="amz-title">USB-C Dual Monitor Docking Station</div>
                    <div class="amz-price">$129<sup>00</sup></div>
                  </div>
                  <div class="amz-status-line">
                    <span class="amz-instock">In Stock</span>
                    <span class="amz-prime"><b>✓</b>prime</span>
                    <span class="tag tag-work">Work Expense</span>
                  </div>
                  <div class="amz-actions-line">
                    <span class="amz-qty-pill">${TRASH_SVG}<span>1</span><span>+</span></span>
                    <span class="amz-sep">|</span><span>Delete</span>
                    <span class="amz-sep">|</span><span>Save for later</span>
                  </div>
                </div>
              </div>

              <div class="amz-row">
                <span class="amz-check">✓</span>
                <div class="amz-thumb">${ITEM_ICONS.blocks}</div>
                <div class="amz-details">
                  <div class="amz-title-line">
                    <div class="amz-title">Creative Building Blocks (1,000 pcs)</div>
                    <div class="amz-price">$49<sup>99</sup></div>
                  </div>
                  <div class="amz-status-line">
                    <span class="amz-instock">In Stock</span>
                    <span class="amz-prime"><b>✓</b>prime</span>
                    <span class="tag tag-gift">Holiday Gift</span>
                  </div>
                  <div class="amz-actions-line">
                    <span class="amz-qty-pill">${TRASH_SVG}<span>1</span><span>+</span></span>
                    <span class="amz-sep">|</span><span>Delete</span>
                    <span class="amz-sep">|</span><span>Save for later</span>
                  </div>
                </div>
              </div>

              <div class="amz-row amz-row-fade">
                <span class="amz-check">✓</span>
                <div class="amz-thumb">${ITEM_ICONS.lamp}</div>
                <div class="amz-details">
                  <div class="amz-title-line">
                    <div class="amz-title">Dimmable Desk Lamp — Warm White</div>
                    <div class="amz-price">$42<sup>50</sup></div>
                  </div>
                  <div class="amz-status-line">
                    <span class="amz-instock">In Stock</span>
                    <span class="tag tag-home">Home Project</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="amz-side-col">
            <div class="amz-buybox">
              <div class="amz-sub-txt">
                Subtotal (11 items):
                <strong>$487.42</strong>
              </div>
              <div class="amz-gift-opt">
                <span class="amz-gift-box"></span>
                <span>This order contains a gift</span>
              </div>
              <div class="amz-checkout-btn">Proceed to checkout</div>
            </div>

            <div class="amz-chaos-box">
              <div class="amz-chaos-title">4 Orders Tangled</div>
              <div class="amz-chaos-tags">
                <span class="tag tag-gift">Gifts</span>
                <span class="tag tag-groc">Groceries</span>
                <span class="tag tag-work">Work</span>
                <span class="tag tag-home">Home</span>
              </div>
              <div class="amz-chaos-note">Can't check out one category without unchecking or removing the rest.</div>
            </div>
          </div>
        </div>

        <div class="amz-footer-pain">
          <span class="pain-icon">!</span>
          <span>Remove items one by one just to check out one order.</span>
        </div>
      </div>
    </section>

    <!-- CENTER ARROW -->
    <div class="vs-arrow">
      <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
        <path d="M5 12h14" />
        <path d="m13 6 6 6-6 6" />
      </svg>
    </div>

    <!-- RIGHT: WITH STYX -->
    <section class="side-right">
      <div class="eyebrow eyebrow-after">
        <img src="${logoDataUri}" alt="" />
        With <span>Styx Multi-Cart</span>
      </div>
      <h1 class="heading">Separate Carts for<br/><span class="accent-orange">Gifts, Groceries &amp; Work</span></h1>
      <p class="subhead">Clear, save, and restore any cart using your Amazon Lists.</p>

      <div class="styx-panel-wrap">
        <div class="styx-panel">
          <div class="styx-header">
            <div class="styx-brand">
              <img src="${logoDataUri}" alt="" />
              <div>
                <div class="styx-brand-name">Styx Multi-Cart</div>
                <div class="styx-brand-tag">From Cart Chaos to Checkout Bliss</div>
              </div>
            </div>
          </div>

          <div class="styx-body">
            <div class="styx-section-row">
              <span class="styx-section-label">Your Carts</span>
              <span class="styx-pill-count">4 carts ↗</span>
            </div>
            <div class="styx-actions">
              <div class="styx-action-btn styx-action-clear">
                ${CLEAR_ICON_SVG}
                <span>Clear Amazon<br/>cart</span>
              </div>
              <div class="styx-action-btn styx-action-save">
                ${SAVE_ICON_SVG}
                <span>Save Amazon cart<br/>for later</span>
              </div>
            </div>

            <div class="styx-carts">
              <div class="styx-cart-row highlight">
                <div class="send-callout"><span>Send all</span> to Amazon cart</div>
                <div class="styx-cart-left">
                  ${CHEVRON_SVG}
                  <span class="styx-cart-title">Holiday Gifts</span>
                  <span class="styx-cart-count">6 items</span>
                </div>
                <div class="styx-cart-right">
                  <div class="styx-icon-list">${LIST_ICON_SVG}</div>
                  <div class="styx-icon-send">${SEND_ALL_ICON_SVG}</div>
                </div>
              </div>

              <div class="styx-cart-row">
                <div class="styx-cart-left">
                  ${CHEVRON_SVG}
                  <span class="styx-cart-title">Weekly Groceries</span>
                  <span class="styx-cart-count">12 items</span>
                </div>
                <div class="styx-cart-right">
                  <div class="styx-icon-list">${LIST_ICON_SVG}</div>
                  <div class="styx-icon-send">${SEND_ALL_ICON_SVG}</div>
                </div>
              </div>

              <div class="styx-cart-row">
                <div class="styx-cart-left">
                  ${CHEVRON_SVG}
                  <span class="styx-cart-title">Work Supplies</span>
                  <span class="styx-cart-count">4 items</span>
                </div>
                <div class="styx-cart-right">
                  <div class="styx-icon-list">${LIST_ICON_SVG}</div>
                  <div class="styx-icon-send">${SEND_ALL_ICON_SVG}</div>
                </div>
              </div>

              <div class="styx-cart-row">
                <div class="styx-cart-left">
                  ${CHEVRON_SVG}
                  <span class="styx-cart-title">Home Project</span>
                  <span class="styx-cart-count">5 items</span>
                </div>
                <div class="styx-cart-right">
                  <div class="styx-icon-list">${LIST_ICON_SVG}</div>
                  <div class="styx-icon-send">${SEND_ALL_ICON_SVG}</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="trust-strip">
          <span class="trust-item"><span class="trust-check">✓</span> Synced via Amazon Lists</span>
          <span class="trust-item"><span class="trust-check">✓</span> Free cart clearing &amp; saving</span>
          <span class="trust-item"><span class="trust-check">✓</span> Private by design</span>
        </div>
      </div>
    </section>
  </div>
</body>
</html>`;

async function launch() {
  const opts = { args: ["--window-size=1400,1000", "--disable-gpu"] };
  try {
    return await chromium.launch(opts);
  } catch {
    return await chromium.launch({ ...opts, channel: "chrome" });
  }
}

const browser = await launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
  });
  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate(async () => {
    await Promise.all(
      Array.from(document.images).map((img) => (img.complete ? null : img.decode()))
    );
  });
  await page.locator(".canvas").screenshot({ path: outPath, type: "png" });
  console.log(`wrote ${path.relative(root, outPath)} (1280x800)`);
} finally {
  await browser.close();
}
