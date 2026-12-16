/**
 * popup.js — drives the extension popup.
 *
 * All real work happens in the background service worker;
 * this file just renders state and forwards button clicks.
 */

(function () {
  "use strict";

  // ---- i18n ---------------------------------------------------------------
  // Chrome's chrome.i18n.getMessage() resolves _locales/<locale>/messages.json
  // by the browser's UI language. `t()` is a thin convenience wrapper; `applyI18n`
  // walks the DOM once (and again for any dynamically-inserted subtree) applying
  // data-i18n (textContent) and data-i18n-attr (pipe-delimited attr:key pairs).
  // The Safari bundle stores placeholders as {{N}} (scripts/safari-i18n-tokens.py)
  // because Safari's getMessage drops `$N` after a non-space char; substitute
  // them here. Chrome's files still use $N, so this is a no-op there.
  function t(key, subs) {
    try {
      const msg = chrome.i18n.getMessage(key, subs);
      if (!msg) return key;
      const list = subs == null ? [] : Array.isArray(subs) ? subs : [subs];
      return msg.replace(/\{\{(D|\d)\}\}/g, (m, n) =>
        n === "D" ? "$" : list[n - 1] == null ? m : String(list[n - 1]));
    } catch (_e) {
      return key;
    }
  }

  function applyI18n(root) {
    const scope = root || document;
    scope.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.getAttribute("data-i18n"));
    });
    scope.querySelectorAll("[data-i18n-attr]").forEach((el) => {
      const spec = el.getAttribute("data-i18n-attr") || "";
      spec.split("|").forEach((pair) => {
        const idx = pair.indexOf(":");
        if (idx < 0) return;
        const attr = pair.slice(0, idx).trim();
        const key = pair.slice(idx + 1).trim();
        if (attr && key) el.setAttribute(attr, t(key));
      });
    });
  }

  // The native Chrome side panel loads this page with ?surface=sidepanel so
  // it can fill the panel's width/height instead of the fixed popup size.
  // ("panel" is the legacy in-page-iframe value, kept for safety.)
  const _surface = new URLSearchParams(location.search).get("surface");
  if (
    _surface === "sidepanel" ||
    _surface === "panel" ||
    _surface === "floating"
  ) {
    document.documentElement.dataset.surface = _surface;
  }

  // In the side panel (and the floating modal iframe), window.close() would
  // tear the whole surface down — the user then has to reopen it. Only the
  // fixed-size toolbar popup should auto-dismiss to "get out of the way" after
  // an op; the panel/modal stays put beside/over the page. Guard every close()
  // call with this. (window.close() is a no-op inside an iframe anyway, but we
  // skip the auto-dismiss flows so the modal doesn't try to vanish mid-task.)
  const IS_FLOATING_SURFACE = _surface === "floating";
  const IS_PANEL_SURFACE =
    _surface === "sidepanel" || _surface === "panel" || IS_FLOATING_SURFACE;

  // Safari serves extension pages from safari-web-extension://. On Safari the
  // premium unlock is an App Store In-App Purchase handled by the native host
  // app (Apple guideline 3.1.1), not an ExtensionPay/Stripe checkout tab.
  const IS_SAFARI = chrome.runtime
    .getURL("")
    .startsWith("safari-web-extension://");

  // Launch the native host app's StoreKit purchase via its custom URL scheme.
  // A custom-scheme navigation in the extension popup would tear the popup
  // down, so we fire it through a throwaway hidden iframe instead — the app
  // comes forward showing the plans (price, terms, legal links) and the user
  // taps a plan to open the system purchase sheet; the popup stays put.
  function launchHostAppPurchase(plan) {
    const known = plan === "lifetime" ? "lifetime" : "annual";
    const url = "styxmulticart://purchase?plan=" + encodeURIComponent(known);
    const frame = document.createElement("iframe");
    frame.style.display = "none";
    frame.src = url;
    document.body.appendChild(frame);
    setTimeout(() => frame.remove(), 1500);
    pollForPurchaseCompletion();
  }

  // The host app's StoreKit purchase sheet runs outside the extension, so
  // there's no push channel telling the popup a purchase just completed
  // (SafariWebExtensionHandler only answers when asked — see its header
  // comment). Poll a few times after launching checkout so premium unlocks
  // without the user having to close/reopen the surface or reload the page.
  // Cheap: MC_REFRESH_ENTITLEMENT is a local UserDefaults read, no network.
  let purchasePollTimer = null;
  function pollForPurchaseCompletion() {
    clearTimeout(purchasePollTimer);
    let attempts = 0;
    const tick = async () => {
      attempts++;
      const res = await send({ type: "MC_REFRESH_ENTITLEMENT" });
      if (res && res.ok) refresh();
      const ent = await send({ type: "MC_GET_ENTITLEMENT" });
      const premium = ent && ent.ok && ent.entitlement && ent.entitlement.tier === "premium";
      if (premium || attempts >= 45) return;
      purchasePollTimer = setTimeout(tick, 4000);
    };
    purchasePollTimer = setTimeout(tick, 3000);
  }

  // ---- DOM refs ----------------------------------------------------------

  const $name = document.getElementById("mc-name");
  const $save = document.getElementById("mc-save");
  const $clear = document.getElementById("mc-clear");
  const $list = document.getElementById("mc-list");
  const $count = document.getElementById("mc-list-count");
  const $empty = document.getElementById("mc-empty");
  const $toast = document.getElementById("mc-toast");
  const $toastTitle = document.getElementById("mc-toast-title");
  const $toastDetail = document.getElementById("mc-toast-detail");
  const $template = document.getElementById("mc-item-template");
  const $amazonListTemplate = document.getElementById("mc-amazon-list-template");
  const $amazonListsRefresh = document.getElementById("mc-amazon-lists-refresh");
  const $amazonListsStatus = document.getElementById("mc-amazon-lists-status");
  const $amazonLists = $list;
  const $diagnose = document.getElementById("mc-diagnose");
  const $debugOutput = document.getElementById("mc-debug-output");
  const $debugPanel = document.getElementById("mc-debug");
  const $debugEntState = document.getElementById("mc-debug-ent-state");
  const $copyLogs = document.getElementById("mc-copy-logs");
  const $combineBtn = document.getElementById("mc-combine");
  const $combineBar = document.getElementById("mc-combine-bar");
  const $combineStatus = document.getElementById("mc-combine-status");
  const $combineContinue = document.getElementById("mc-combine-continue");
  const $combineCancel = document.getElementById("mc-combine-cancel");
  const $combineModal = document.getElementById("mc-combine-modal");
  const $moveModal = document.getElementById("mc-move-modal");
  const $moveList = $moveModal.querySelector(".mc-move-list");
  const $moveCreate = $moveModal.querySelector('[data-action="move-create"]');
  const $moveThumb = $moveModal.querySelector(".mc-move-thumb");
  const $moveItemName = $moveModal.querySelector(".mc-move-item-name");
  const $qtyPop = document.getElementById("mc-qty-pop");
  const $qtyPopVal = $qtyPop.querySelector(".mc-qty-pop-val");
  const $interceptToggle = document.getElementById("mc-intercept-toggle");
  const $relabelToggle = document.getElementById("mc-relabel-toggle");
  const $fabpulseToggle = document.getElementById("mc-fabpulse-toggle");
  const $sidepanelToggle = document.getElementById("mc-sidepanel-toggle");
  const $gotoCarts = document.getElementById("mc-goto-carts");
  const $saveForLater = document.getElementById("mc-save-for-later");
  const $displaySection = document.getElementById(
    "mc-settings-display-section"
  );
  const $createNew = document.getElementById("mc-create-new");
  const $themeToggle = document.getElementById("mc-theme-toggle");

  // Entitlement / paywall UI refs.
  const $headerPremiumBadge = document.getElementById("mc-header-premium-badge");
  const $tierStrip = document.getElementById("mc-tier-strip");
  const $tierBadge = document.getElementById("mc-tier-badge");
  const $tierUsage = document.getElementById("mc-tier-usage");
  const $tierUpgrade = document.getElementById("mc-tier-upgrade");
  const $lapsedBanner = document.getElementById("mc-lapsed-banner");
  const $lapsedCount = document.getElementById("mc-lapsed-count");
  const $lapsedSuffix = document.getElementById("mc-lapsed-suffix");
  const $lapsedRenew = document.getElementById("mc-lapsed-renew");
  const $paywallModal = document.getElementById("mc-paywall-modal");
  const $paywallTitle = document.getElementById("mc-paywall-title");
  const $paywallSub = document.getElementById("mc-paywall-sub");

  // Confirm-dialog refs (in-popup replacement for window.confirm).
  const $confirmModal = document.getElementById("mc-confirm-modal");
  const $confirmCard = $confirmModal.querySelector(".mc-confirm-card");
  const $confirmKicker = document.getElementById("mc-confirm-kicker");
  const $confirmTitle = document.getElementById("mc-confirm-title");
  const $confirmBody = document.getElementById("mc-confirm-body");
  const $confirmOk = document.getElementById("mc-confirm-ok");
  const $confirmAlt = document.getElementById("mc-confirm-alt");
  const $confirmCancel = document.getElementById("mc-confirm-cancel");

  // Prompt-dialog refs (in-popup replacement for window.prompt).
  const $promptModal = document.getElementById("mc-prompt-modal");
  const $promptTitle = document.getElementById("mc-prompt-title");
  const $promptBody = document.getElementById("mc-prompt-body");
  const $promptForm = document.getElementById("mc-prompt-form");
  const $promptInput = document.getElementById("mc-prompt-input");
  const $promptOk = document.getElementById("mc-prompt-ok");
  const $promptCancel = document.getElementById("mc-prompt-cancel");

  // Cached at popup boot. Developer mode is unlocked by typing the code
  // STYXDEV while the Settings modal is open (see the Settings section below).
  // Once unlocked, Ctrl+Alt+D and 5-clicking the tagline toggle the debug
  // panel — both are gated on this flag, so production users never trigger
  // them. mc.dev.v1 in chrome.storage.local is the source of truth, mirrored
  // here and in the service worker / content scripts.
  let devModeEnabled = false;

  // ---- Diagnostic logging --------------------------------------------------
  // Mirrors the service-worker / content-script loggers: when Developer mode is
  // on, dlog/dwarn forward popup-side logs (and uncaught errors) to the SW's
  // diagnostic ring via MC_LOG_PUSH, so "Copy diagnostic logs" gathers them
  // alongside the rest. Gated on devModeEnabled, which already tracks mc.dev.v1.
  const mcStringifyArgs = (args) =>
    args
      .map((v) => {
        if (typeof v === "string") return v;
        try { return JSON.stringify(v); } catch (_) { return String(v); }
      })
      .join(" ");
  function mcForwardLog(level, args) {
    try {
      chrome.runtime.sendMessage({
        type: "MC_LOG_PUSH",
        entry: { ts: Date.now(), ctx: "popup", level, url: location.href, msg: mcStringifyArgs(args) },
      });
    } catch (_) {}
  }
  const dlog = (...a) => { if (!devModeEnabled) return; console.log(...a); mcForwardLog("log", a); };
  const dwarn = (...a) => { if (!devModeEnabled) return; console.warn(...a); mcForwardLog("warn", a); };
  window.addEventListener("error", (e) => {
    if (!devModeEnabled) return;
    mcForwardLog("error", [`uncaught: ${e.message} @ ${e.filename}:${e.lineno}`]);
  });
  window.addEventListener("unhandledrejection", (e) => {
    if (!devModeEnabled) return;
    mcForwardLog("error", [`unhandledrejection: ${(e.reason && e.reason.message) || e.reason}`]);
  });
  void dlog;
  void dwarn;

  // Cached entitlement from the last MC_LIST_CARTS / MC_GET_ENTITLEMENT response.
  // See docs/MONETIZATION_PLAN.md. Always populated before render() runs.
  let currentEntitlement = {
    tier: "free",
    isPremium: false,
    limit: 3,
    count: 0,
    premiumUntil: null,
    autoRenew: false,
    source: null,
  };

  // Persistent dismissal snoozes for the tier strip and lapsed banner. Each
  // value is the timestamp at which the user last clicked ×; the surface stays
  // hidden until DISMISS_SNOOZE_MS has elapsed, then it comes back. Also reset
  // on entitlement state changes via the debug menu and (eventually) the
  // payment-provider hook in Phase 3.
  const DISMISS_KEY = "mc.ui.dismissed.v1";
  const DISMISS_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
  // Shape: { tierStrip: number|null, lapsedBanner: number|null } where number
  // is a Date.now() timestamp captured when the user clicked ×.
  let uiDismissed = { tierStrip: null, lapsedBanner: null };

  function isSnoozed(key, now) {
    const ts = uiDismissed[key];
    if (!ts) return false;
    return now - ts < DISMISS_SNOOZE_MS;
  }

  // ---- Messaging ---------------------------------------------------------

  /** Wraps chrome.runtime.sendMessage with a Promise + nicer error shape. */
  function send(message, timeoutMs = 10000) {
    return new Promise((resolve) => {
      let done = false;
      const timeout = setTimeout(() => {
        if (done) return;
        done = true;
        resolve({
          ok: false,
          error: t("popup_err_noSwResponse"),
        });
      }, timeoutMs);

      chrome.runtime.sendMessage(message, (response) => {
        if (done) return;
        done = true;
        clearTimeout(timeout);
        if (chrome.runtime.lastError) {
          resolve({
            ok: false,
            error: chrome.runtime.lastError.message || t("popup_err_unknownError"),
          });
          return;
        }
        resolve(response || { ok: false, error: t("popup_err_noSwResponse") });
      });
    });
  }

  // ---- Toast -------------------------------------------------------------

  let toastTimer = null;
  /**
   * Shared toast — same card as the on-page toast (observer.js) and the
   * injected one (pageShowStatus in the service worker).
   *
   * `kind`: "error" (red + !), "done" (green + tick), "live" (pulsing orange,
   * stays up until replaced or dismissed), or omitted for the neutral accent
   * used by ordinary one-line messages. `opts.detail` adds a second line and
   * `opts.duration` overrides the auto-hide.
   */
  function toast(message, kind, opts) {
    const { detail = "", duration = null } = opts || {};
    $toastTitle.textContent = message;
    $toastDetail.textContent = detail;
    $toast.classList.toggle("mc-toast-error", kind === "error");
    $toast.classList.toggle("mc-toast-done", kind === "done");
    $toast.classList.toggle("mc-toast-live", kind === "live");
    $toast.hidden = false;
    clearTimeout(toastTimer);
    // A live toast tracks an operation that outlives this call, so it has no
    // timer — the next toast() call replaces it.
    if (kind === "live") return;
    toastTimer = setTimeout(() => {
      $toast.hidden = true;
    }, duration != null ? duration : kind === "error" ? 4200 : 2600);
  }

  // ---- Confirm dialog (in-popup replacement for window.confirm) ----------
  //
  // Returns a Promise<boolean>. Resolves true on OK, false on Cancel /
  // backdrop / Escape. Only one confirm can be live at a time — if a new
  // call comes in while another is open, the older one auto-cancels.

  let confirmPending = null;

  function confirmDialog(opts) {
    // Resolves "ok" | "alt" | false. Strings rather than booleans so a dialog
    // can offer a second affirmative action; every caller that only cares
    // about yes/no still works, because "ok"/"alt" are truthy and cancel is
    // still false.
    const {
      title = t("popup_confirm_defaultTitle"),
      message = "",
      emphasis = null,
      okLabel = t("popup_action_ok"),
      cancelLabel = t("popup_action_cancel"),
      altLabel = null,
      destructive = false,
      variant = null,
    } = opts || {};

    // Auto-cancel any previous pending confirm.
    if (confirmPending) confirmPending.resolve(false);

    $confirmTitle.textContent = title;
    $confirmBody.textContent = "";
    if (emphasis && typeof emphasis === "object") {
      const before = emphasis.before || "";
      const text = emphasis.text || "";
      const after = emphasis.after || "";
      if (before) $confirmBody.appendChild(document.createTextNode(before));
      const strong = document.createElement("strong");
      strong.className = "mc-confirm-emphasis";
      strong.textContent = text;
      $confirmBody.appendChild(strong);
      if (after) $confirmBody.appendChild(document.createTextNode(after));
    } else {
      $confirmBody.textContent = message;
    }
    $confirmOk.textContent = okLabel;
    $confirmCancel.textContent = cancelLabel;
    $confirmOk.classList.toggle("mc-btn-danger", !!destructive);

    // Optional second affirmative. When present it becomes the primary action
    // and the OK button steps down to a secondary style, so the recommended
    // path (e.g. "Save & Clear") reads as the default rather than the
    // destructive one.
    $confirmAlt.hidden = !altLabel;
    if (altLabel) {
      $confirmAlt.textContent = altLabel;
      $confirmOk.classList.remove("mc-btn-primary");
      $confirmOk.classList.add("mc-btn-ghost");
    } else {
      $confirmOk.classList.add("mc-btn-primary");
      $confirmOk.classList.remove("mc-btn-ghost");
    }

    // The "cart" variant reskins the card to match the on-page cart dialog
    // (cream card, kicker, right-aligned actions). Reset in the resolver below.
    const isCartVariant = variant === "cart";
    $confirmCard.classList.toggle("mc-confirm-cart", isCartVariant);
    $confirmKicker.hidden = !isCartVariant;

    $confirmModal.hidden = false;
    $confirmModal.removeAttribute("inert");
    // Focus the primary action so Enter picks it: the alt button when it
    // exists, otherwise OK.
    setTimeout(() => (altLabel ? $confirmAlt : $confirmOk).focus(), 0);

    return new Promise((resolve) => {
      confirmPending = {
        resolve: (value) => {
          if (!confirmPending) return;
          confirmPending = null;
          $confirmModal.hidden = true;
          $confirmModal.setAttribute("inert", "");
          $confirmOk.classList.remove("mc-btn-danger");
          $confirmAlt.hidden = true;
          $confirmCard.classList.remove("mc-confirm-cart");
          $confirmKicker.hidden = true;
          resolve(value);
        },
      };
    });
  }

  $confirmModal.addEventListener("click", (e) => {
    const action = e.target.closest("[data-action]")?.dataset.action;
    if (action === "confirm-ok") {
      confirmPending?.resolve("ok");
    } else if (action === "confirm-alt") {
      confirmPending?.resolve("alt");
    } else if (action === "confirm-cancel") {
      confirmPending?.resolve(false);
    }
  });

  // Esc closes (cancel); Enter on OK is handled natively by focus.
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (confirmPending) {
      e.preventDefault();
      confirmPending.resolve(false);
    } else if (promptPending) {
      e.preventDefault();
      promptPending.resolve(null);
    }
  });

  // ---- Prompt dialog (in-popup replacement for window.prompt) ------------
  //
  // Returns a Promise<string|null>. Resolves to the entered string on OK
  // (after trim, if configured), or null on Cancel / backdrop / Escape.
  // Only one prompt can be live at a time.

  let promptPending = null;

  function promptDialog(opts) {
    const {
      title = t("popup_prompt_defaultTitle"),
      message = "",
      placeholder = "",
      initialValue = "",
      okLabel = t("popup_action_ok"),
      cancelLabel = t("popup_action_cancel"),
      maxLength = 60,
      allowEmpty = false,
      trim = true,
    } = opts || {};

    if (promptPending) promptPending.resolve(null);

    $promptTitle.textContent = title;
    if (message) {
      $promptBody.textContent = message;
      $promptBody.hidden = false;
    } else {
      $promptBody.textContent = "";
      $promptBody.hidden = true;
    }
    $promptInput.value = initialValue;
    $promptInput.placeholder = placeholder;
    $promptInput.maxLength = maxLength;
    $promptOk.textContent = okLabel;
    $promptCancel.textContent = cancelLabel;

    $promptModal.hidden = false;
    $promptModal.removeAttribute("inert");
    // The floating in-page modal renders this popup inside an iframe on
    // amazon.com. A lone setTimeout(0) focus can miss when the iframe hasn't
    // taken frame-focus yet (or the host page grabs it back), leaving a caret
    // that swallows no keystrokes. Grab the window first and retry a few times
    // so the input reliably becomes the active element. Mirrors the on-page
    // picker's create-name field, which needs the same treatment.
    const focusPromptInput = () => {
      try {
        window.focus();
      } catch (_e) {}
      try {
        $promptInput.focus();
        $promptInput.select();
      } catch (_e) {}
    };
    focusPromptInput();
    setTimeout(focusPromptInput, 0);
    setTimeout(focusPromptInput, 60);
    requestAnimationFrame(focusPromptInput);

    return new Promise((resolve) => {
      promptPending = {
        config: { allowEmpty, trim },
        resolve: (value) => {
          if (!promptPending) return;
          promptPending = null;
          $promptModal.hidden = true;
          $promptModal.setAttribute("inert", "");
          resolve(value);
        },
      };
    });
  }

  function submitPrompt() {
    if (!promptPending) return;
    const { allowEmpty, trim } = promptPending.config;
    let value = $promptInput.value;
    if (trim) value = value.trim();
    if (!allowEmpty && value === "") {
      // Nudge user — flash the input, keep dialog open.
      $promptInput.focus();
      $promptInput.classList.add("mc-input-error");
      setTimeout(() => $promptInput.classList.remove("mc-input-error"), 400);
      return;
    }
    promptPending.resolve(value);
  }

  $promptForm.addEventListener("submit", (e) => {
    e.preventDefault();
    submitPrompt();
  });

  $promptModal.addEventListener("click", (e) => {
    const action = e.target.closest("[data-action]")?.dataset.action;
    if (action === "prompt-cancel") {
      promptPending?.resolve(null);
    }
    // prompt-ok is the submit button — handled via the form submit listener.
  });

  // ---- Loading helper ----------------------------------------------------

  async function withLoading(button, fn) {
    button.classList.add("mc-loading");
    button.disabled = true;
    try {
      return await fn();
    } finally {
      button.classList.remove("mc-loading");
      button.disabled = false;
    }
  }

  // ---- Live operation status ---------------------------------------------
  //
  // Save / clear / restore / add-to-list run for many seconds in the service
  // worker, which acknowledges the request immediately and keeps working. So a
  // button's own await ends almost at once and, without this, the panel shows
  // nothing while the on-page toast counts items. We poll MC_GET_STATUS, show
  // what is happening (spinner + progressive label on the button that started
  // it, plus a banner with the live step), and make the rest of the list block
  // inert so a second operation can't be started on top of it. The service
  // worker enforces the same rule with its own lock — this is the visible half.

  const $listBlock = document.querySelector(".mc-list-block");
  const $opStatus = document.getElementById("mc-op-status");
  const $opTitle = document.getElementById("mc-op-title");
  const $opDetail = document.getElementById("mc-op-detail");
  const OP_BUTTONS = [
    { kind: "save", el: $saveForLater, key: "popup_op_saving" },
    { kind: "clear", el: $clear, key: "popup_op_clearing" },
  ];
  let opBusy = false;
  let opKind = "other";
  let listsVersionSeen = null;
  let opOptimisticUntil = 0;
  let opPollInFlight = false;
  let opPollTimer = null;

  function setOpButtonBusy(btn, busy, text) {
    if (!btn) return;
    const label =
      btn.querySelector(".mc-cart-action-label") || btn.querySelector("[data-i18n]");
    if (busy) {
      if (label && label.dataset.idleText == null) label.dataset.idleText = label.textContent;
      if (label) label.textContent = text;
      btn.classList.add("mc-op-busy");
      btn.setAttribute("aria-busy", "true");
    } else {
      if (label && label.dataset.idleText != null) {
        label.textContent = label.dataset.idleText;
        delete label.dataset.idleText;
      }
      btn.classList.remove("mc-op-busy");
      btn.removeAttribute("aria-busy");
    }
  }

  function applyOpStatus(status) {
    const busy = !!(status && status.busy);
    const kind = (status && status.kind) || "other";
    opBusy = busy;
    opKind = busy ? kind : "other";

    document.documentElement.toggleAttribute("data-op-busy", busy);
    if ($listBlock) $listBlock.inert = busy;
    for (const b of OP_BUTTONS) setOpButtonBusy(b.el, busy && b.kind === kind, t(b.key));

    if ($opStatus) {
      $opStatus.hidden = !busy;
      if (busy) {
        $opTitle.textContent = (status && status.title) || t("popup_op_working");
        const detail = (status && status.detail) || "";
        $opDetail.textContent = detail;
        $opDetail.hidden = !detail;
      }
    }

  }

  async function pollOpStatus() {
    if (opPollInFlight) return;
    opPollInFlight = true;
    try {
      const status = await send({ type: "MC_GET_STATUS" }, 3000);
      // A transport failure comes back as {ok:false} with no `busy` — leave the
      // UI as it is rather than flipping it on a dropped message.
      if (!status || typeof status.busy !== "boolean") return;
      // The service worker bumps this when a save / create-list finishes. Reload
      // the cards (forced: refresh() is a no-op once the first load is done, and
      // the worker serves a cached snapshot otherwise) so the new cart shows up,
      // even if the panel wasn't visible while it was being built.
      if (typeof status.listsVersion === "number") {
        if (listsVersionSeen === null) {
          listsVersionSeen = status.listsVersion;
        } else if (status.listsVersion !== listsVersionSeen) {
          listsVersionSeen = status.listsVersion;
          loadAmazonLists(true);
        }
      }
      // We just started something: the service worker may not have taken its
      // lock yet, so don't let an "idle" answer cancel the optimistic state.
      if (!status.busy && Date.now() < opOptimisticUntil) return;
      applyOpStatus(status);
    } finally {
      opPollInFlight = false;
    }
  }

  function scheduleOpPoll() {
    clearTimeout(opPollTimer);
    if (document.visibilityState === "hidden") return;
    // Fast while something is running; slow when idle, just to notice work
    // started from elsewhere (the on-page buttons, another tab).
    opPollTimer = setTimeout(async () => {
      await pollOpStatus();
      scheduleOpPoll();
    }, opBusy ? 500 : 2500);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") pollOpStatus();
    scheduleOpPoll();
  });

  /** Run a long operation's start request with the busy UI up immediately. */
  async function runOp(kind, fn) {
    opOptimisticUntil = Date.now() + 2500;
    applyOpStatus({ busy: true, kind });
    try {
      return await fn();
    } finally {
      opOptimisticUntil = 0;
      pollOpStatus();
      scheduleOpPoll();
    }
  }

  // ---- Rendering ---------------------------------------------------------

  function formatRelative(iso) {
    const then = new Date(iso).getTime();
    if (Number.isNaN(then)) return "";
    const diff = Date.now() - then;
    const sec = Math.round(diff / 1000);
    if (sec < 60) return t("popup_time_justNow");
    const min = Math.round(sec / 60);
    if (min < 60) return t("popup_time_minAgo", [min]);
    const hr = Math.round(min / 60);
    if (hr < 24) return t("popup_time_hrAgo", [hr]);
    const day = Math.round(hr / 24);
    if (day < 30) return t("popup_time_dayAgo", [day]);
    return new Date(iso).toLocaleDateString();
  }

  // Cache of the most recent carts list, keyed by id. Used by the inline
  // editor so it can re-render rows without another background round-trip.
  const cartCache = new Map();

  function isUsableThumb(url) {
    return Boolean(
      url &&
        !url.startsWith("data:") &&
        !url.includes("loadIndicators") &&
        !url.includes("transparent-pixel")
    );
  }

  // How many tiles show before the strip collapses behind a "+N more" toggle.
  const THUMB_CAP = 6;
  // Cart ids whose thumbnail strip is currently expanded past the cap.
  const expandedThumbs = new Set();

  // Build one interactive item tile. On editable carts the tile carries the
  // controls the old Edit panel used to: an X to remove, a quantity badge
  // that opens the +/- popover, and click-the-picture to move the item.
  function makeThumbTile(item, locked) {
    const tile = document.createElement("div");
    tile.className = "mc-thumb";
    tile.dataset.asin = item.asin || "";
    tile.title = item.title || item.asin || "";

    if (isUsableThumb(item.image)) {
      const img = document.createElement("img");
      img.className = "mc-thumb-img";
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      img.src = item.image;
      img.alt = "";
      // If Amazon's CDN refuses the URL, fall back to the title placeholder.
      img.onerror = () => {
        img.remove();
        tile.classList.add("mc-thumb-noimg");
      };
      tile.appendChild(img);
    } else {
      tile.classList.add("mc-thumb-noimg");
    }

    const ph = document.createElement("span");
    ph.className = "mc-thumb-ph";
    ph.setAttribute("aria-hidden", "true");
    ph.textContent = (item.title || item.asin || "?").slice(0, 16);
    tile.appendChild(ph);

    if (item.unavailable === true) {
      tile.classList.add("mc-thumb-unavailable");
      tile.title = `${item.title || item.asin || t("popup_genericItem")} — ${
        item.unavailableReason || t("popup_unavailable")
      }`;
      const badge = document.createElement("span");
      badge.className = "mc-thumb-unavailable-badge";
      badge.textContent = t("popup_unavailable");
      tile.appendChild(badge);
      return tile;
    }

    if (locked) {
      // Read-only carts: no controls, but keep the count visible.
      const qty = document.createElement("span");
      qty.className = "mc-thumb-qty mc-thumb-qty-static";
      qty.textContent = String(item.quantity || 1);
      tile.appendChild(qty);
      return tile;
    }

    // The tile body is the "move" affordance.
    tile.dataset.action = "thumb-move";
    tile.setAttribute("role", "button");
    tile.tabIndex = 0;
    tile.setAttribute(
      "aria-label",
      t("popup_thumb_moveAriaLabel", [item.title || item.asin || t("popup_genericItem")])
    );

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "mc-thumb-remove";
    remove.dataset.action = "thumb-remove";
    remove.title = t("popup_thumb_removeTitle");
    remove.setAttribute("aria-label", t("popup_thumb_removeAriaLabel", [item.title || item.asin || t("popup_genericItem")]));
    remove.textContent = "×";
    tile.appendChild(remove);

    const qty = document.createElement("button");
    qty.type = "button";
    qty.className = "mc-thumb-qty";
    qty.dataset.action = "thumb-qty";
    qty.title = t("popup_thumb_qtyTitle");
    qty.setAttribute("aria-label", t("popup_thumb_qtyAriaLabel", [item.quantity || 1]));
    qty.textContent = String(item.quantity || 1);
    tile.appendChild(qty);

    return tile;
  }

  function renderCartThumbs(thumbs, cart) {
    if (!thumbs) return;
    thumbs.innerHTML = "";
    const items = cart.items || [];
    if (items.length === 0) return;
    const locked = cart.access === "readonly";
    const overflow = items.length > THUMB_CAP;
    const expanded = expandedThumbs.has(cart.id);
    const shown = !overflow || expanded ? items.length : THUMB_CAP;

    for (let i = 0; i < shown; i++) {
      thumbs.appendChild(makeThumbTile(items[i], locked));
    }
    if (overflow) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "mc-item-thumb-more";
      more.dataset.action = "thumb-more";
      if (expanded) {
        more.textContent = t("popup_thumb_showLess");
        more.setAttribute("aria-label", t("popup_thumb_showFewerAriaLabel"));
      } else {
        more.textContent = `+${items.length - THUMB_CAP}`;
        more.setAttribute("aria-label", t("popup_thumb_showMoreAriaLabel", [items.length - THUMB_CAP]));
      }
      thumbs.appendChild(more);
    }
  }

  function renderItem(cart) {
    const node = $template.content.firstElementChild.cloneNode(true);
    node.dataset.id = cart.id;

    // Lapsed-premium read-only carts: visible but action buttons disabled
    // (except Delete, which is always allowed for cleanup). See
    // docs/MONETIZATION_PLAN.md.
    const isLocked = cart.access === "readonly";
    if (isLocked) {
      node.classList.add("mc-item-locked");
      node.dataset.access = "readonly";
      // Real clickable upgrade pill, replaces the old CSS ::before label.
      // Clicking it opens the paywall in renew mode.
      const lockPill = document.createElement("button");
      lockPill.type = "button";
      lockPill.className = "mc-item-lock-pill";
      lockPill.dataset.action = "lock-upgrade";
      lockPill.title = t("popup_lockPill_title");
      lockPill.textContent = t("popup_lockPill_label");
      node.prepend(lockPill);
    }

    if (combineState.active) {
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "mc-select-checkbox";
      cb.setAttribute("aria-label", t("popup_combine_selectAriaLabel", [cart.name]));
      cb.checked = combineState.selected.includes(cart.id);
      node.classList.toggle("mc-item-selected", cb.checked);
      node.prepend(cb);
    }

    const nameBtn = node.querySelector(".mc-item-name");
    nameBtn.textContent = cart.name;
    if (isLocked) {
      // Strip rename affordance — CSS handles visuals, this kills the action.
      nameBtn.setAttribute("disabled", "");
      nameBtn.setAttribute("title", t("popup_locked_renameTitle"));
      nameBtn.dataset.action = "rename-locked";
    }

    const totalQty = (cart.items || []).reduce(
      (n, it) => n + (it.quantity || 1),
      0
    );
    node.querySelector(".mc-item-count").textContent =
      t("popup_item_countQty", [itemCountText(cart.items.length), totalQty]);

    const host = (cart.host || "www.amazon.com").replace(/^www\./, "");
    node.querySelector(".mc-item-meta").textContent =
      t("popup_item_hostSaved", [host, formatRelative(cart.savedAt)]);

    // Amazon-list sync state. When linked, show a "Synced · View list" line
    // and relabel the save button to make re-syncing obvious.
    const syncEl = node.querySelector(".mc-item-sync");
    const saveBtn = node.querySelector('button[data-action="save-to-list"]');
    if (syncEl && cart.amazonListId && cart.syncedAt) {
      syncEl.hidden = false;
      syncEl.innerHTML = "";
      const tick = document.createElement("span");
      tick.className = "mc-sync-ok";
      tick.textContent = t("popup_sync_synced", [formatRelative(cart.syncedAt)]);
      syncEl.appendChild(tick);
      if (cart.amazonListUrl) {
        syncEl.appendChild(document.createTextNode(" · "));
        const a = document.createElement("a");
        a.className = "mc-sync-link";
        a.href = cart.amazonListUrl;
        a.textContent = t("popup_sync_viewList");
        // Navigate the existing Amazon tab in place (same as the per-list
        // "View on Amazon" link) rather than opening a new tab.
        a.addEventListener("click", (e) => {
          e.preventDefault();
          openInActiveTab(a.href);
        });
        syncEl.appendChild(a);
      }
      if (saveBtn) saveBtn.textContent = t("popup_sync_updateAmazonList");
    } else if (syncEl) {
      syncEl.hidden = true;
    }

    const thumbs = node.querySelector(".mc-item-thumbs");
    renderCartThumbs(thumbs, cart);

    // Disable write actions on locked carts. CSS already grays them, but
    // setting `disabled` ensures keyboard / screen-reader users see the
    // locked state, and the delegated click handlers below skip them.
    if (isLocked) {
      const lockedBtns = node.querySelectorAll(
        'button[data-action="restore"], button[data-action="save-to-list"]'
      );
      lockedBtns.forEach((btn) => {
        btn.setAttribute("disabled", "");
        btn.setAttribute("title", t("popup_locked_useTitle"));
      });
    }

    return node;
  }

  /**
   * Two-group sort: editable carts A–Z first, then read-only carts A–Z.
   * Matches the picker's ordering for consistency across surfaces.
   */
  function sortCartsForDisplay(carts) {
    const cmpName = (a, b) =>
      String(a.name || "").localeCompare(String(b.name || ""), undefined, {
        sensitivity: "base",
        numeric: true,
      });
    const editable = [];
    const locked = [];
    for (const c of carts || []) {
      if (c.access === "readonly") locked.push(c);
      else editable.push(c);
    }
    editable.sort(cmpName);
    locked.sort(cmpName);
    return editable.concat(locked);
  }

  function render(carts) {
    cartCache.clear();
    carts.forEach((c) => cartCache.set(c.id, c));
    $list.innerHTML = "";
    $count.textContent = String(carts.length);
    $empty.hidden = carts.length > 0;
    const ordered = sortCartsForDisplay(carts);
    ordered.forEach((cart) => $list.appendChild(renderItem(cart)));
    renderTierStrip(carts);
    renderLapsedBanner(carts);
  }

  // ---- Tier strip + banners ---------------------------------------------

  /**
   * Render the per-popup tier indicator + usage + upgrade CTA. Hidden when
   * the popup has no carts AND user is on the free plan — keeps the empty
   * state clean for first-time users.
   */
  function renderTierStrip(carts) {
    const ent = currentEntitlement;
    const count = carts.length;
    const limit = ent.limit || 3;
    const premium = !!ent.isPremium;
    const now = Date.now();

    // Premium users see their status in the header badge instead — no strip.
    // Drive the header badge from this same renderer.
    if ($headerPremiumBadge) {
      $headerPremiumBadge.hidden = !premium;
    }

    // Hide the strip when:
    //  - user is premium (header badge covers it), OR
    //  - totally empty free-tier popup (first-run cleanliness), OR
    //  - any locked carts are present (lapsed banner is the dominant signal —
    //    "Renew" is the right CTA for an ex-premium user; "Upgrade" would
    //    be misleading), OR
    //  - user dismissed within the snooze window.
    const hasLocked = carts.some((c) => c.access === "readonly");
    if (premium || count === 0 || hasLocked || isSnoozed("tierStrip", now)) {
      $tierStrip.hidden = true;
      return;
    }
    $tierStrip.hidden = false;

    $tierBadge.textContent = t("popup_tier_free");
    $tierBadge.dataset.tier = "free";

    $tierUsage.textContent = t("popup_tier_usage", [count, limit]);

    $tierUpgrade.hidden = false;
  }

  /**
   * Lapsed banner: shown when a free-tier user has read-only carts visible
   * (i.e., they were premium, kept >3 carts, and the subscription lapsed).
   * Per spec, this banner is persistent and only disappears on renewal or
   * cart cleanup.
   */
  function renderLapsedBanner(carts) {
    const locked = carts.filter((c) => c.access === "readonly").length;
    const now = Date.now();
    if (
      currentEntitlement.isPremium ||
      locked === 0 ||
      isSnoozed("lapsedBanner", now)
    ) {
      $lapsedBanner.hidden = true;
      return;
    }
    $lapsedBanner.hidden = false;
    $lapsedCount.textContent = String(locked);
    $lapsedSuffix.textContent = t(
      locked === 1 ? "popup_lapsed_suffix_one" : "popup_lapsed_suffix_other"
    );
  }

  // ---- Item tile helpers -------------------------------------------------

  function updateRowSummary(li, cart) {
    const totalQty = (cart.items || []).reduce((n, it) => n + (it.quantity || 1), 0);
    li.querySelector(".mc-item-count").textContent =
      t("popup_item_countQty", [itemCountText(cart.items.length), totalQty]);
  }

  async function refresh() {
    await loadAmazonLists();
  }

  // ---- Settings: ATC intercept toggle ------------------------------------

  async function loadInterceptSetting() {
    const res = await send({ type: "MC_GET_INTERCEPT" });
    if (res.ok) $interceptToggle.checked = !!res.enabled;
  }

  $interceptToggle.addEventListener("change", async () => {
    const enabled = $interceptToggle.checked;
    const res = await send({ type: "MC_SET_INTERCEPT", enabled });
    if (!res.ok) {
      // Revert and notify if the write failed.
      $interceptToggle.checked = !enabled;
      toast(res.error || t("popup_err_saveSettingFailed"), "error");
    }
  });

  // ---- Settings: rename Amazon lists to "carts" --------------------------

  async function loadRelabelSetting() {
    if (!$relabelToggle) return;
    const res = await send({ type: "MC_GET_RELABEL" });
    if (res && res.ok) $relabelToggle.checked = res.enabled !== false;
  }

  if ($relabelToggle) {
    $relabelToggle.addEventListener("change", async () => {
      const enabled = $relabelToggle.checked;
      const res = await send({ type: "MC_SET_RELABEL", enabled });
      if (!res || !res.ok) {
        $relabelToggle.checked = !enabled; // revert on failure
        toast((res && res.error) || t("popup_err_saveSettingFailed"), "error");
        return;
      }
      toast(
        enabled
          ? t("popup_toast_relabelOn")
          : t("popup_toast_relabelOff")
      );
    });
  }

  async function loadFabPulseSetting() {
    if (!$fabpulseToggle) return;
    const res = await send({ type: "MC_GET_FAB_PULSE" });
    if (res && res.ok) $fabpulseToggle.checked = res.enabled !== false;
  }

  if ($fabpulseToggle) {
    $fabpulseToggle.addEventListener("change", async () => {
      const enabled = $fabpulseToggle.checked;
      const res = await send({ type: "MC_SET_FAB_PULSE", enabled });
      if (!res || !res.ok) {
        $fabpulseToggle.checked = !enabled; // revert on failure
        toast((res && res.error) || t("popup_err_saveSettingFailed"), "error");
        return;
      }
      toast(enabled ? t("popup_toast_fabPulseOn") : t("popup_toast_fabPulseOff"));
    });
  }

  // ---- "Go to Carts": open the Amazon lists page -------------------------

  if ($gotoCarts) {
    $gotoCarts.addEventListener("click", async () => {
      let host = "www.amazon.com";
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab && tab.url) {
          const u = new URL(tab.url);
          if (/(^|\.)amazon\./i.test(u.hostname)) host = u.hostname;
        }
      } catch (_e) { /* default host is fine */ }
      // Navigate the existing Amazon tab in place instead of forking a new tab
      // — same as the per-list "View on Amazon" links below.
      openInActiveTab(`https://${host}/hz/wishlist/ls`);
    });
  }

  // Navigate the user's EXISTING Amazon tab to `url` (per-list "View on Amazon"
  // links). The popup surface can be a floating iframe on the Amazon page, the
  // side panel, or a compact popover — in all three the active tab in the
  // current window is the Amazon tab to move, so we update it in place rather
  // than spawning a new tab. (A plain <a> can't do this: inside the floating
  // iframe a same-tab link would try to load Amazon INTO the iframe, which
  // Amazon blocks, and target=_blank always forks a new tab.)
  //
  // Routed through the service worker rather than calling chrome.tabs.*
  // directly: on Safari this code also runs inside the floating in-page
  // modal, which is popup.html loaded as an iframe INSIDE the Amazon page's
  // own document. Safari restricts chrome.tabs access from that nested
  // context differently than Chrome does — direct calls silently fail there.
  // The background page is always a first-class extension context on every
  // platform.
  async function openInActiveTab(url) {
    if (!url || url === "#") return;
    const res = await send({ type: "MC_OPEN_IN_ACTIVE_TAB", url });
    if (!res || !res.ok) {
      toast((res && res.error) || "Couldn't open that on Amazon.", "error");
    }
  }

  // ---- Settings: open as side panel vs popup (Chrome only) ---------------
  //
  // The row stays hidden unless the background reports chrome.sidePanel is
  // available — Safari has no side panel, so the choice is moot there.

  async function loadSurfaceSetting() {
    const res = await send({ type: "MC_GET_UI_SURFACE" });
    if (!res || !res.ok || !res.supported) return;
    if ($displaySection) $displaySection.hidden = false;
    $sidepanelToggle.checked = res.surface !== "popup";
  }

  if ($sidepanelToggle) {
    $sidepanelToggle.addEventListener("change", async () => {
      const surface = $sidepanelToggle.checked ? "sidepanel" : "popup";
      const res = await send({ type: "MC_SET_UI_SURFACE", surface });
      if (!res || !res.ok) {
        // Revert and notify if the write failed.
        $sidepanelToggle.checked = surface !== "sidepanel";
        toast((res && res.error) || t("popup_err_saveSettingFailed"), "error");
        return;
      }
      toast(
        surface === "sidepanel"
          ? t("popup_toast_surfaceSidepanel")
          : t("popup_toast_surfacePopup")
      );
    });
  }

  // ---- Settings: light / dark mode toggle --------------------------------

  const MOON_SVG = `<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M13.5 9.5a6 6 0 1 1-7-7 4.5 4.5 0 0 0 7 7z" fill="currentColor"/>
  </svg>`;

  const SUN_SVG = `<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <circle cx="8" cy="8" r="3" fill="currentColor"/>
    <line x1="8" y1="1" x2="8" y2="3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
    <line x1="8" y1="13" x2="8" y2="15" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
    <line x1="1" y1="8" x2="3" y2="8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
    <line x1="13" y1="8" x2="15" y2="8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
    <line x1="3.05" y1="3.05" x2="4.46" y2="4.46" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
    <line x1="11.54" y1="11.54" x2="12.95" y2="12.95" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
    <line x1="12.95" y1="3.05" x2="11.54" y2="4.46" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
    <line x1="4.46" y1="11.54" x2="3.05" y2="12.95" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
  </svg>`;

  function applyTheme(theme) {
    const html = document.documentElement;
    if (theme === "dark" || theme === "light") {
      html.dataset.theme = theme;
    } else {
      delete html.dataset.theme;
    }
    // Show the icon that lets the user switch TO the opposite mode.
    const resolvedDark =
      theme === "dark" ||
      (!theme && window.matchMedia("(prefers-color-scheme: dark)").matches);
    $themeToggle.innerHTML = resolvedDark ? SUN_SVG : MOON_SVG;
    const themeLabel = t(
      resolvedDark ? "popup_theme_switchToLight" : "popup_theme_switchToDark"
    );
    $themeToggle.title = themeLabel;
    $themeToggle.setAttribute("aria-label", themeLabel);
  }

  async function loadThemeSetting() {
    const result = await chrome.storage.local.get("mc.settings.v1");
    const settings = result["mc.settings.v1"];
    const theme =
      settings && typeof settings.theme === "string" ? settings.theme : null;
    applyTheme(theme);
  }

  $themeToggle.addEventListener("click", async () => {
    const current = document.documentElement.dataset.theme || null;
    const resolvedDark =
      current === "dark" ||
      (!current && window.matchMedia("(prefers-color-scheme: dark)").matches);
    const next = resolvedDark ? "light" : "dark";
    applyTheme(next);
    // Persist alongside existing settings without overwriting other keys.
    const result = await chrome.storage.local.get("mc.settings.v1");
    const settings = Object.assign({}, result["mc.settings.v1"] || {});
    settings.theme = next;
    await chrome.storage.local.set({ "mc.settings.v1": settings });
  });

  // ---- Event wiring ------------------------------------------------------

  function defaultName() {
    const d = new Date();
    const day = d.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
    const time = d.toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
    return t("popup_defaultCartName", [day, time]);
  }

  function itemCountText(n) {
    return n === 1 ? t("popup_count_item_one", [n]) : t("popup_count_item_other", [n]);
  }

  $save.addEventListener("click", () => {
    const name = ($name.value || "").trim() || defaultName();
    withLoading($save, async () => {
      const res = await send({ type: "MC_SAVE_CURRENT", name });
      if (res.ok) {
        toast(t("popup_toast_saved", [itemCountText(res.count)]));
        $name.value = "";
        await refresh();
      } else if (!handleEntitlementError(res)) {
        toast(res.error || t("popup_err_saveCartFailed"), "error");
      }
    });
  });

  $clear.addEventListener("click", async () => {
    // Name the stakes when we can — "Save these 12 items" lands far harder
    // than "these items". Falls back to generic wording if there's no active
    // Amazon tab to count from.
    let count = null;
    try {
      const c = await send({ type: "MC_GET_CART_COUNT" });
      if (c && c.ok && Number.isFinite(c.count)) count = c.count;
    } catch (_e) { /* non-fatal — generic copy below */ }
    const these =
      count && count > 0
        ? count === 1
          ? t("popup_thisItem")
          : t("popup_theseNItems", [count])
        : t("popup_theseItems");

    const choice = await confirmDialog({
      title: t("popup_confirm_clear_title"),
      message: t("popup_confirm_clear_message", [these]),
      altLabel: t("popup_confirm_clear_altLabel"),
      okLabel: t("popup_confirm_clear_okLabel"),
      cancelLabel: t("popup_action_cancel"),
      destructive: true,
      variant: "cart",
    });
    if (!choice) return;

    if (choice === "alt") {
      const name = await promptDialog({
        title: t("popup_prompt_saveForLater_title"),
        message: t("popup_prompt_saveAndClear_message"),
        placeholder: t("popup_save_input_placeholder"),
        initialValue: defaultName(),
        okLabel: t("popup_confirm_clear_altLabel"),
      });
      if (name == null) return;

      runOp("clear", async () => {
        const res = await send({ type: "MC_SAVE_AND_CLEAR", name });
        if (res.ok) {
          toast(t("popup_toast_savingThenClearing"));
          if (!IS_PANEL_SURFACE) setTimeout(() => window.close(), 1200);
        } else if (!handleEntitlementError(res)) {
          toast(res.error || t("popup_err_saveCartFailed"), "error");
        }
      });
      return;
    }

    runOp("clear", async () => {
      const res = await send({ type: "MC_CLEAR_CURRENT" });
      if (res.ok) {
        toast(
          res.alreadyEmpty
            ? t("popup_toast_cartAlreadyEmpty")
            : t("popup_toast_clearingCart")
        );
        // Get out of the way: progress continues as a toast on the page,
        // which this popover would otherwise cover.
        if (!res.alreadyEmpty && !IS_PANEL_SURFACE)
          setTimeout(() => window.close(), 1200);
      } else {
        toast(res.error || t("popup_err_clearCartFailed"), "error");
      }
    });
  });

  // Save the live Amazon cart into a new cart WITHOUT clearing it — the
  // same driver as "Save & Clear", minus the clear step. Asks for a name first
  // (pre-filled with a dated suggestion, so Enter still works as a one-tap
  // save) and does nothing if the user backs out.
  if ($saveForLater) {
    $saveForLater.addEventListener("click", async () => {
      const name = await promptDialog({
        title: t("popup_prompt_saveForLater_title"),
        message: t("popup_prompt_saveForLater_message"),
        placeholder: t("popup_save_input_placeholder"),
        initialValue: defaultName(),
        okLabel: t("popup_action_save"),
      });
      if (name == null) return;

      runOp("save", async () => {
        const res = await send({
          type: "MC_SAVE_FOR_LATER",
          name,
        });
        if (res.ok) {
          toast(t("popup_toast_savingForLater", [itemCountText(res.saving)]));
          if (!IS_PANEL_SURFACE) setTimeout(() => window.close(), 1200);
        } else if (!handleEntitlementError(res)) {
          toast(res.error || t("popup_err_saveCartFailed"), "error");
        }
      });
    });
  }

  // ---- Combine mode ------------------------------------------------------

  const combineState = {
    active: false,
    selected: [], // up to 2 cart ids, oldest first
  };

  function setCombineMode(on) {
    combineState.active = on;
    combineState.selected = [];
    document.body.classList.toggle("mc-combine-active", on);
    $combineBar.hidden = !on;
    $combineBtn.textContent = on ? t("popup_action_done") : t("popup_combine_mergeCarts");
    $combineBtn.classList.toggle("mc-btn-active", on);
    updateCombineStatus();
    // Force a re-render so checkboxes appear/disappear and any prior
    // selection visual state resets.
    refresh();
  }

  function updateCombineStatus() {
    if (!combineState.active) return;
    const n = combineState.selected.length;
    if (n === 0) {
      $combineStatus.textContent = t("popup_combine_pickTwo");
    } else if (n === 1) {
      $combineStatus.textContent = t("popup_combine_pickOneMore");
    } else {
      $combineStatus.textContent = t("popup_combine_readyToMerge");
    }
    $combineContinue.disabled = n !== 2;
  }

  function toggleCombineSelection(id) {
    const idx = combineState.selected.indexOf(id);
    if (idx >= 0) {
      combineState.selected.splice(idx, 1);
    } else {
      if (combineState.selected.length >= 2) {
        // Drop the oldest selection to make room for the new one.
        combineState.selected.shift();
      }
      combineState.selected.push(id);
    }
    // Update visuals without a full refresh.
    Array.from($list.querySelectorAll("li.mc-item")).forEach((li) => {
      const selected = combineState.selected.includes(li.dataset.id);
      li.classList.toggle("mc-item-selected", selected);
      const cb = li.querySelector(".mc-select-checkbox");
      if (cb) cb.checked = selected;
    });
    updateCombineStatus();
  }

  // ---- Combine modal -----------------------------------------------------

  function openCombineModal() {
    if (combineState.selected.length !== 2) return;
    const [idA, idB] = combineState.selected;
    const cartA = cartCache.get(idA);
    const cartB = cartCache.get(idB);
    if (!cartA || !cartB) {
      toast(t("popup_err_loadBothCartsFailed"), "error");
      return;
    }
    // Cross-region guard — fail fast before showing the modal.
    if (!hostsMatch(cartA.host, cartB.host)) {
      toast(
        t("popup_err_crossRegionMerge", [cartA.name, cartA.host, cartB.name, cartB.host]),
        "error"
      );
      return;
    }

    // Populate every slot in the modal.
    $combineModal.querySelectorAll('[data-slot="a"]').forEach((el) => {
      el.textContent = cartA.name;
    });
    $combineModal.querySelectorAll('[data-slot="b"]').forEach((el) => {
      el.textContent = cartB.name;
    });
    $combineModal.dataset.cartA = idA;
    $combineModal.dataset.cartB = idB;
    $combineModal.hidden = false;
    // `inert` is the right tool here: it hides the subtree from AT and
    // also removes focusability. Toggling aria-hidden on a focused
    // ancestor trips Chrome's a11y guard (see the "Blocked aria-hidden
    // on an element because its descendant retained focus" warning).
    $combineModal.removeAttribute("inert");
  }

  function closeCombineModal() {
    // Move focus out of the modal BEFORE we mark it inert, otherwise
    // browsers still see a focused descendant inside an inert/hidden
    // subtree for one frame.
    const active = document.activeElement;
    if (active && $combineModal.contains(active)) {
      active.blur();
    }
    $combineModal.setAttribute("inert", "");
    $combineModal.hidden = true;
    delete $combineModal.dataset.cartA;
    delete $combineModal.dataset.cartB;
  }

  function hostsMatch(a, b) {
    const norm = (h) => (h || "www.amazon.com").toLowerCase().replace(/^www\./, "");
    return norm(a) === norm(b);
  }

  async function performCombine(sourceId, targetId) {
    const cartA = cartCache.get(sourceId);
    const cartB = cartCache.get(targetId);
    const res = await send({
      type: "MC_COMBINE_CARTS",
      sourceId,
      targetId,
    });
    if (!res.ok) {
      if (!handleEntitlementError(res)) {
        toast(res.error || t("popup_err_combineCartsFailed"), "error");
      }
      return;
    }
    const bits = [];
    if (res.added) bits.push(t("popup_combine_itemsAdded", [itemCountText(res.added)]));
    if (res.qtyBumped) bits.push(t("popup_combine_qtyBumped", [res.qtyBumped]));
    const detail = bits.length ? ` (${bits.join(", ")})` : "";
    toast(
      t("popup_combine_merged", [
        (cartA && cartA.name) || res.sourceName,
        (cartB && cartB.name) || res.targetName,
        detail,
      ])
    );
    closeCombineModal();
    setCombineMode(false);
    await refresh();
  }

  // ---- Move-item modal ---------------------------------------------------
  //
  // Clicking an item's thumbnail in the edit panel opens this modal, which
  // lists every other cart the item can move into (same region, editable).
  // Picking one hands the move off to the background and re-opens the source
  // cart's edit panel so the user keeps their place.

  function openMoveModal(li, asin) {
    const sourceId = li.dataset.id;
    const source = cartCache.get(sourceId);
    if (!source) return;
    const item = (source.items || []).find((it) => it.asin === asin);
    if (!item) return;

    // Candidate destinations: every other cart on the same Amazon host that
    // isn't read-only. (The background re-checks all of this; this is just
    // so we don't offer carts that would be rejected.)
    const candidates = [];
    cartCache.forEach((cart, id) => {
      if (id === sourceId) return;
      if (cart.access === "readonly") return;
      if (!hostsMatch(cart.host, source.host)) return;
      candidates.push(cart);
    });
    candidates.sort((a, b) =>
      String(a.name || "").localeCompare(String(b.name || ""), undefined, {
        sensitivity: "base",
        numeric: true,
      })
    );

    // Populate the item header.
    if (isUsableThumb(item.image)) {
      $moveThumb.src = item.image;
      $moveThumb.style.visibility = "";
      $moveThumb.onerror = () => { $moveThumb.style.visibility = "hidden"; };
    } else {
      $moveThumb.removeAttribute("src");
      $moveThumb.style.visibility = "hidden";
    }
    $moveItemName.textContent = item.title || item.asin || t("popup_untitled");

    // Build the cart list.
    $moveList.innerHTML = "";
    $moveList.classList.toggle("mc-move-list-scrollable", candidates.length > 3);
    if (candidates.length === 0) {
      const empty = document.createElement("li");
      empty.className = "mc-move-empty";
      empty.textContent = t("popup_move_noOtherCarts");
      $moveList.appendChild(empty);
    } else {
      candidates.forEach((cart) => {
        const li2 = document.createElement("li");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "mc-move-option";
        btn.dataset.action = "move-go";
        btn.dataset.targetId = cart.id;
        const count = (cart.items || []).length;
        const host = (cart.host || "www.amazon.com").replace(/^www\./, "");
        const name = document.createElement("span");
        name.className = "mc-move-option-name";
        name.textContent = cart.name;
        const meta = document.createElement("span");
        meta.className = "mc-move-option-meta";
        meta.textContent = `${itemCountText(count)}${host ? ` · ${host}` : ""}`;
        btn.append(name, meta);
        li2.appendChild(btn);
        $moveList.appendChild(li2);
      });
    }

    $moveModal.dataset.sourceId = sourceId;
    $moveModal.dataset.asin = asin;
    document.body.classList.add("mc-move-modal-open");
    $moveModal.hidden = false;
    $moveModal.removeAttribute("inert");
  }

  function closeMoveModal() {
    const active = document.activeElement;
    if (active && $moveModal.contains(active)) active.blur();
    $moveModal.setAttribute("inert", "");
    $moveModal.hidden = true;
    document.body.classList.remove("mc-move-modal-open");
    $moveList.classList.remove("mc-move-list-scrollable");
    delete $moveModal.dataset.sourceId;
    delete $moveModal.dataset.asin;
  }

  async function performMove(sourceId, targetId, asin) {
    const target = cartCache.get(targetId);
    const res = await send({
      type: "MC_MOVE_ITEM_BETWEEN_CARTS",
      sourceId,
      targetId,
      asin,
    });
    if (!res.ok) {
      if (!handleEntitlementError(res)) {
        toast(res.error || t("popup_err_moveItemFailed"), "error");
      }
      return;
    }
    closeMoveModal();
    closeQtyPop();
    const where = (target && target.name) || res.targetName || t("popup_genericCart");
    toast(t("popup_toast_moved", [res.itemTitle, where]));
    // Refresh so both the source and destination carts reflect the move.
    await refresh();
  }

  async function createMoveDestinationAndMove() {
    const sourceId = $moveModal.dataset.sourceId;
    const asin = $moveModal.dataset.asin;
    const source = sourceId ? cartCache.get(sourceId) : null;
    if (!sourceId || !asin || !source) {
      toast(t("popup_err_createDestinationFailed"), "error");
      return;
    }

    // Let the prompt modal take focus cleanly while the move modal stays as
    // the visual context behind it.
    $moveModal.setAttribute("inert", "");
    const name = await promptDialog({
      title: t("popup_prompt_createDestination_title"),
      placeholder: t("popup_save_input_placeholder"),
      okLabel: t("popup_action_create"),
    });
    if (!$moveModal.hidden) $moveModal.removeAttribute("inert");
    if (name == null) return;

    await withLoading($moveCreate, async () => {
      const res = await send({
        type: "MC_CREATE_EMPTY_CART",
        name,
        host: source.host || "www.amazon.com",
      });
      if (!res.ok) {
        if (!handleEntitlementError(res)) {
          toast(res.error || t("popup_err_createCartFailed"), "error");
        }
        return;
      }
      const targetId = res.cart && res.cart.id;
      if (!targetId) {
        toast(t("popup_err_createdButNotMoved"), "error");
        await refresh();
        return;
      }
      await performMove(sourceId, targetId, asin);
    });
  }

  // ---- Item tile actions -------------------------------------------------

  // Reflect a quantity change on the tile badge (and the live popover, if it
  // happens to be open for this same item).
  function updateQtyBadge(li, asin, qty) {
    const badge = li.querySelector(
      `.mc-thumb[data-asin="${CSS.escape(asin)}"] .mc-thumb-qty`
    );
    if (badge) badge.textContent = String(qty);
    if (qtyPopCtx && qtyPopCtx.cartId === li.dataset.id && qtyPopCtx.asin === asin) {
      $qtyPopVal.textContent = String(qty);
    }
  }

  async function applyQuantity(li, asin, nextQty) {
    const id = li.dataset.id;
    const cart = cartCache.get(id);
    if (!cart) return;
    const item = (cart.items || []).find((it) => it.asin === asin);
    if (!item) return;
    const clamped = Math.max(1, Math.min(99, Math.round(nextQty) || 1));
    if (clamped === item.quantity) return;
    const prev = item.quantity;
    item.quantity = clamped;
    updateRowSummary(li, cart);
    updateQtyBadge(li, asin, clamped);
    const res = await send({ type: "MC_UPDATE_ITEM_QUANTITY", id, asin, quantity: clamped });
    if (!res.ok) {
      item.quantity = prev;
      updateRowSummary(li, cart);
      updateQtyBadge(li, asin, prev);
      if (!handleEntitlementError(res)) {
        toast(res.error || t("popup_err_updateQtyFailed"), "error");
      }
    }
  }

  async function removeItem(li, asin) {
    const id = li.dataset.id;
    const cart = cartCache.get(id);
    if (!cart) return;
    const item = (cart.items || []).find((it) => it.asin === asin);
    if (!item) return;
    const itemName = item.title || asin;
    // Removing the cart's last item deletes the cart itself — confirm that
    // case only. Ordinary removals are instant (per the X-on-a-tile model).
    const isLast = (cart.items || []).length <= 1;
    if (isLast) {
      const ok = await confirmDialog({
        title: t("popup_confirm_removeLast_title"),
        emphasis: {
          before: t("popup_confirm_removeLast_before"),
          text: itemName,
          after: t("popup_confirm_removeLast_after"),
        },
        okLabel: t("popup_confirm_removeLast_okLabel"),
        destructive: true,
      });
      if (!ok) return;
    }
    closeQtyPop();
    const res = await send({ type: "MC_REMOVE_ITEM_FROM_CART", id, asin });
    if (!res.ok) {
      if (!handleEntitlementError(res)) {
        toast(res.error || t("popup_err_removeItemFailed"), "error");
      }
      return;
    }
    if (res.cartDeleted) {
      toast(t("popup_toast_cartEmptiedRemoved"));
      await refresh();
      return;
    }
    cart.items = cart.items.filter((it) => it.asin !== asin);
    updateRowSummary(li, cart);
    renderCartThumbs(li.querySelector(".mc-item-thumbs"), cart);
  }

  // ---- Quantity popover --------------------------------------------------
  //
  // Clicking a tile's count badge opens a small −/+ popover anchored to it.
  // It stays open across clicks so the user can tap several times; an outside
  // click or Escape closes it.

  let qtyPopCtx = null; // { cartId, asin } while open

  function openQtyPop(anchorEl, cartId, asin) {
    const cart = cartCache.get(cartId);
    const item = cart && (cart.items || []).find((it) => it.asin === asin);
    if (!item) return;
    qtyPopCtx = { cartId, asin };
    $qtyPopVal.textContent = String(item.quantity || 1);

    // Reveal first so we can measure it, then anchor above the badge (or
    // below if there's no room up top).
    $qtyPop.hidden = false;
    $qtyPop.style.left = "0px";
    $qtyPop.style.top = "0px";
    const a = anchorEl.getBoundingClientRect();
    const p = $qtyPop.getBoundingClientRect();
    let left = a.left + a.width / 2 - p.width / 2;
    let top = a.top - p.height - 6;
    if (top < 4) top = a.bottom + 6;
    left = Math.max(4, Math.min(left, window.innerWidth - p.width - 4));
    $qtyPop.style.left = `${left}px`;
    $qtyPop.style.top = `${top}px`;
  }

  function closeQtyPop() {
    if (!qtyPopCtx && $qtyPop.hidden) return;
    $qtyPop.hidden = true;
    qtyPopCtx = null;
  }

  $qtyPop.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn || !qtyPopCtx) return;
    const { cartId, asin } = qtyPopCtx;
    const li = $list.querySelector(`li.mc-item[data-id="${CSS.escape(cartId)}"]`);
    const cart = cartCache.get(cartId);
    const item = cart && (cart.items || []).find((it) => it.asin === asin);
    if (!li || !item) return;
    const cur = item.quantity || 1;
    const next = btn.dataset.action === "qty-pop-inc" ? cur + 1 : cur - 1;
    applyQuantity(li, asin, next);
  });

  // Outside-click closes the popover. Capture phase so it settles before the
  // $list handler that may be (re)opening it from a badge click.
  document.addEventListener(
    "click",
    (e) => {
      if ($qtyPop.hidden) return;
      if ($qtyPop.contains(e.target)) return;
      // A click on a count badge re-opens/repositions; let that handler run.
      if (e.target.closest('[data-action="thumb-qty"]')) return;
      closeQtyPop();
    },
    true
  );

  // ---- Tile interactions (remove / quantity / move / expand) -------------

  $list.addEventListener("click", (e) => {
    // Combine mode swallows clicks on a row as selection toggles. We
    // intentionally ignore item controls while picking carts.
    if (combineState.active) {
      const li = e.target.closest("li.mc-item");
      if (!li) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      toggleCombineSelection(li.dataset.id);
      return;
    }

    const hit = e.target.closest(".mc-item-thumbs [data-action]");
    if (!hit) return;
    const li = hit.closest("li.mc-item");
    if (!li) return;
    const action = hit.dataset.action;

    if (action === "thumb-more") {
      const id = li.dataset.id;
      if (expandedThumbs.has(id)) expandedThumbs.delete(id);
      else expandedThumbs.add(id);
      const cart = cartCache.get(id);
      if (cart) renderCartThumbs(li.querySelector(".mc-item-thumbs"), cart);
      return;
    }

    const tile = hit.closest(".mc-thumb");
    const asin = tile ? tile.dataset.asin : hit.dataset.asin;
    if (action === "thumb-remove") {
      removeItem(li, asin);
    } else if (action === "thumb-qty") {
      openQtyPop(hit, li.dataset.id, asin);
    } else if (action === "thumb-move") {
      openMoveModal(li, asin);
    }
  });

  // Keyboard activation for the move tile (role="button"). Only the tile
  // itself activates — the inner X / quantity buttons handle their own keys.
  $list.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const tile = e.target;
    if (!(tile.classList && tile.classList.contains("mc-thumb"))) return;
    if (tile.dataset.action !== "thumb-move") return;
    e.preventDefault();
    const li = tile.closest("li.mc-item");
    if (li) openMoveModal(li, tile.dataset.asin);
  });

  // Delegated handler for per-cart actions.
  $list.addEventListener("click", async (e) => {
    // Item-tile controls are handled by the dedicated listener above; skip
    // here so we don't double-fire on their data-action buttons.
    if (e.target.closest(".mc-item-thumbs")) return;
    const button = e.target.closest("button[data-action]");
    if (!button) return;
    const li = button.closest("li.mc-item");
    if (!li) return;
    const id = li.dataset.id;
    const action = button.dataset.action;

    // Read-only carts: clicking the upgrade pill opens the paywall in
    // renew mode. Same destination as the lapsed banner's Renew button.
    if (action === "lock-upgrade") {
      const nameEl = li.querySelector(".mc-item-name");
      openPaywall("renew", {
        lockedNames: nameEl ? [nameEl.textContent] : [],
      });
      return;
    }

    if (action === "restore") {
      const cartName =
        li.querySelector(".mc-item-name").textContent.trim() || t("popup_thisFallback");
      const ok = await confirmDialog({
        title: t("popup_confirm_switch_title"),
        message: t("popup_confirm_switch_message", [cartName]),
        okLabel: t("popup_action_switch"),
      });
      if (!ok) return;

      withLoading(button, async () => {
        const res = await send({ type: "MC_RESTORE_CART", id });
        if (res.ok) {
          const total = res.total || 0;
          toast(t("popup_toast_switchingCarts", [itemCountText(total)]));
          // Get out of the way: progress continues as a toast on the page,
          // which this popover would otherwise cover.
          if (!IS_PANEL_SURFACE) setTimeout(() => window.close(), 1200);
        } else if (!handleEntitlementError(res)) {
          toast(res.error || t("popup_err_switchCartsFailed"), "error");
        }
      });
    } else if (action === "save-to-list") {
      const cartName =
        li.querySelector(".mc-item-name").textContent.trim() || t("popup_thisCartFallback");
      const cart = cartCache.get(id);
      const isUpdate = !!(cart && cart.amazonListId && cart.syncedAt);
      const ok = await confirmDialog({
        title: isUpdate ? t("popup_confirm_updateList_title") : t("popup_confirm_saveToList_title"),
        message: isUpdate
          ? t("popup_confirm_updateList_message", [cartName])
          : t("popup_confirm_saveToList_message", [cartName]),
        okLabel: isUpdate ? t("popup_action_update") : t("popup_action_saveToAmazon"),
      });
      if (!ok) return;
      withLoading(button, async () => {
        toast(t("popup_toast_savingToAmazonList"));
        // Long timeout: the save creates a list + opens a product tab and only
        // returns when done. Result carries added/failed/reason for display.
        const res = await send({ type: "MC_SAVE_CART_TO_LIST", cartId: id }, 120000);
        if (res.ok) {
          const msg = res.failed
            ? t("popup_toast_savedPartial", [res.added, res.total, res.failed])
            : t("popup_toast_savedToAmazonList", [itemCountText(res.added)]);
          toast(msg);
          await refresh();
        } else if (!handleEntitlementError(res)) {
          toast(res.error || t("popup_err_saveToAmazonFailed"), "error");
        }
      });
    } else if (action === "rename") {
      const current = li.querySelector(".mc-item-name").textContent;
      const next = await promptDialog({
        title: t("popup_prompt_renameCart_title"),
        placeholder: t("popup_prompt_renameCart_placeholder"),
        initialValue: current,
        okLabel: t("popup_action_rename"),
      });
      if (next == null) return;
      if (next === current) return;
      withLoading(button, async () => {
        const res = await send({
          type: "MC_RENAME_CART",
          id,
          name: next,
        });
        if (res.ok) {
          await refresh();
        } else if (!handleEntitlementError(res)) {
          toast(res.error || t("popup_err_renameFailed"), "error");
        }
      });
    } else if (action === "delete") {
      const current = li.querySelector(".mc-item-name").textContent;
      const ok = await confirmDialog({
        title: t("popup_confirm_deleteCart_title"),
        message: t("popup_confirm_deleteCart_message", [current]),
        okLabel: t("popup_action_delete"),
        destructive: true,
      });
      if (!ok) return;
      withLoading(button, async () => {
        const res = await send({ type: "MC_DELETE_CART", id });
        if (res.ok) {
          toast(t("popup_toast_deleted"));
          await refresh();
        } else {
          toast(res.error || t("popup_err_deleteFailed"), "error");
        }
      });
    }
  });

  // ---- Amazon Lists dashboard --------------------------------------------

  const amazonListCache = new Map();
  // Last list snapshot exactly as the service worker returned it. The paywall
  // reads locked names from here; amazonListCache is not reliable for that
  // because expanding a list rewrites its cached access for the thumbnail
  // renderer.
  let amazonListsSnapshot = [];
  let amazonListsLoaded = false;
  let amazonListsLoadPromise = null;

  function listHostname(url) {
    try {
      return new URL(url).hostname;
    } catch (_e) {
      return "";
    }
  }

  function setAmazonListExpanded(card, expanded) {
    const toggle = card.querySelector('[data-action="toggle-amazon-list"]');
    const thumbs = card.querySelector(".mc-item-thumbs");
    const actions = card.querySelector(".mc-amazon-list-actions");
    card.classList.toggle("mc-amazon-list-expanded", expanded);
    toggle.setAttribute("aria-expanded", String(expanded));
    if (thumbs) thumbs.hidden = !expanded;
    if (actions) actions.hidden = !expanded;
  }

  function updateAmazonListCard(card, list) {
    const items = list.items || [];
    const availableItems = items.filter((item) => item.unavailable !== true);
    const unavailableCount = items.length - availableItems.length;
    const totalQty = items.reduce((sum, item) => sum + (item.quantity || 1), 0);
    const count = card.querySelector(".mc-item-count");
    count.textContent =
      t("popup_item_countQty", [itemCountText(items.length), totalQty]) +
      (unavailableCount
        ? t("popup_amazonList_unavailableSuffix", [unavailableCount])
        : "");
    card.dataset.countKnown = "1"; // real count is in — the poll can skip it
    const status = card.querySelector(".mc-amazon-list-load-status");
    status.hidden = true;
    status.textContent = "";
    renderCartThumbs(card.querySelector(".mc-item-thumbs"), list);
    // Icon-only button (arrow → cart); the label lives in the tooltip.
    const addAll = card.querySelector('[data-action="load-amazon-list-cart"]');
    addAll.disabled = availableItems.length === 0;
    addAll.title = availableItems.length
      ? unavailableCount
        ? t("popup_amazonList_addAvailable_title", [itemCountText(availableItems.length)])
        : t("popup_amazonList_addAll_title")
      : t("popup_amazonList_noAvailableItems");
  }

  async function ensureAmazonListItems(card, forceRefresh = false) {
    const id = card.dataset.listId;
    const shouldForce = forceRefresh || card.dataset.forceRefresh === "1";
    const cached = amazonListCache.get(id);
    if (cached && Array.isArray(cached.items) && !shouldForce) return cached;

    const status = card.querySelector(".mc-amazon-list-load-status");
    status.hidden = false;
    status.textContent = t("popup_amazonList_loadingItems");
    const res = await send(
      {
        type: "MC_GET_AMAZON_LIST",
        listId: id,
        host: card.dataset.host || "",
        forceRefresh: shouldForce,
      },
      30000
    );
    if (!res.ok || !res.list) {
      status.textContent = res.error || t("popup_err_loadAmazonListFailed");
      status.classList.add("mc-amazon-list-load-error");
      return null;
    }

    status.classList.remove("mc-amazon-list-load-error");
    const list = Object.assign({}, cached || {}, res.list, {
      id: `amazon:${id}`,
      access: "readonly",
    });
    amazonListCache.set(id, list);
    cartCache.set(list.id, list); // reuse the proven read-only thumbnail renderer
    card.dataset.id = list.id;
    delete card.dataset.forceRefresh;
    updateAmazonListCard(card, list);
    return list;
  }

  // Warm list contents after the cards are on screen. This is deliberately
  // fire-and-forget: the panel paints labels immediately, while the service
  // worker reads up to three list pages at a time in helper tabs. Locked lists
  // are skipped because their contents are not usable on the current tier.
  function scheduleAmazonListPrefetch(lists, forceRefresh = false) {
    const warmable = (Array.isArray(lists) ? lists : [])
      .filter((list) => list && list.listId && list.access !== "locked")
      .map((list) => ({ listId: list.listId }));
    if (!warmable.length) return;
    const host = listHostname(
      (lists.find((list) => list && list.url) || {}).url || ""
    );
    const run = () => {
      void send({
        type: "MC_PREFETCH_AMAZON_LISTS",
        host,
        lists: warmable,
        forceRefresh: forceRefresh === true,
      }).catch(() => {});
    };
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(run, { timeout: 1000 });
    } else {
      setTimeout(run, 0);
    }
  }

  function renderAmazonListCard(list, forceItems = false) {
    const node = $amazonListTemplate.content.firstElementChild.cloneNode(true);
    const fullHost = listHostname(list.url);
    node.dataset.listId = list.listId;
    node.dataset.host = fullHost;
    if (forceItems) node.dataset.forceRefresh = "1";
    const nameEl = node.querySelector(".mc-amazon-list-name");
    nameEl.textContent = list.name || t("popup_amazonList_genericName");
    const metaEl = node.querySelector(".mc-amazon-list-meta");
    const open = node.querySelector(".mc-amazon-list-open");
    open.href = list.url || "#";
    // Show the item count when we already know it. It's often unknown at first
    // paint (the wishlist index page prints no reliable count), so fall back to
    // the "View items" affordance and let background prefetch fill it in
    // latently (pollListCounts). `data-count-known` marks cards the poll can
    // skip. updateAmazonListCard replaces this with "N items · M qty" on expand.
    const countEl = node.querySelector(".mc-item-count");
    // Guard null/"" explicitly — Number(null) and Number("") are both 0, which
    // would mislabel a count-less list as "0 items".
    const listCount =
      list.count == null || list.count === "" ? NaN : Number(list.count);
    if (Number.isFinite(listCount) && listCount >= 0) {
      countEl.textContent = itemCountText(listCount);
      node.dataset.countKnown = "1";
    } else {
      countEl.textContent = t("popup_amazonList_viewItems");
    }
    if (list.access === "locked") {
      // Free-tier cart beyond the limit: gray it out, drop the add-all action,
      // and route clicks to the paywall (handled in the list click listener).
      node.classList.add("mc-amazon-list-locked");
      node.dataset.locked = "1";
      const addAll = node.querySelector(".mc-amazon-list-addall");
      if (addAll) addAll.remove();
      // The only meta worth showing: why the cart is grayed out.
      metaEl.textContent = t("popup_amazonList_premiumUpgradeToUse");
      metaEl.hidden = false;
      nameEl.setAttribute("aria-label", t("popup_amazonList_unlockAriaLabel", [list.name || t("popup_genericCart")]));
    } else {
      // "host · Amazon list" told the user nothing — drop it entirely.
      metaEl.textContent = "";
      metaEl.hidden = true;
      nameEl.setAttribute("aria-label", t("popup_amazonList_showItemsAriaLabel", [list.name || t("popup_amazonList_genericName")]));
    }
    amazonListCache.set(list.listId, Object.assign({}, list));
    return node;
  }

  async function loadAmazonLists(forceRefresh = false) {
    if (!$amazonLists) return;
    if (amazonListsLoaded && !forceRefresh) return;
    if (amazonListsLoadPromise && !forceRefresh) return amazonListsLoadPromise;

    amazonListsLoadPromise = (async () => {
      $amazonListsStatus.hidden = false;
      $amazonListsStatus.textContent = t("popup_lists_loading");
      $amazonLists.innerHTML = "";
      const res = await send({
        type: "MC_LIST_AMAZON_LISTS",
        forceRefresh: forceRefresh === true,
      });
      if (!res.ok) {
        $amazonListsStatus.textContent =
          res.error || t("popup_err_loadAmazonListsFailed");
        $empty.hidden = true;
        return;
      }
      const lists = res.lists || [];
      amazonListsSnapshot = lists;
      $count.textContent = String(lists.length);
      if (!lists.length) {
        $amazonListsStatus.hidden = true;
        $empty.hidden = false;
        amazonListsLoaded = true;
        return;
      }
      $empty.hidden = true;
      $amazonListsStatus.hidden = true;
      if (forceRefresh) {
        amazonListCache.clear();
        cartCache.clear();
        expandedThumbs.clear();
      }
      lists.forEach((list) =>
        $amazonLists.appendChild(renderAmazonListCard(list, forceRefresh))
      );
      amazonListsLoaded = true;
      // Labels are up. The service worker fills missing counts in its
      // background prefetch queue (invisible tabs); poll the cheap counts map
      // and drop each number in as it lands, so the user never waits on a
      // spinner.
      pollListCounts();
      scheduleAmazonListPrefetch(lists, forceRefresh);
    })();

    try {
      await amazonListsLoadPromise;
    } finally {
      amazonListsLoadPromise = null;
    }
  }

  // Latently fill card counts the first render didn't know. Polls the SW's
  // cached counts (no Amazon driving) and updates each card as its count
  // appears, stopping once every card is known or after a hard cap so it can't
  // spin forever. Re-entrant-safe: a fresh call cancels the previous timer.
  let countPollTimer = null;
  function stopCountPolling() {
    if (countPollTimer) {
      clearTimeout(countPollTimer);
      countPollTimer = null;
    }
  }
  async function pollListCounts(attempt = 0) {
    stopCountPolling();
    if (!$amazonLists) return;
    const cards = Array.from(
      $amazonLists.querySelectorAll(".mc-amazon-list-card")
    );
    const pending = cards.filter((c) => c.dataset.countKnown !== "1");
    if (!pending.length || attempt > 20) return; // all in, or gave up (~30s)

    const res = await send({ type: "MC_GET_LIST_COUNTS" });
    const counts = (res && res.ok && res.counts) || {};
    pending.forEach((card) => {
      const id = String(card.dataset.listId || "").toUpperCase();
      const n = counts[id];
      if (typeof n === "number") {
        const el = card.querySelector(".mc-item-count");
        if (el) el.textContent = itemCountText(n);
        card.dataset.countKnown = "1";
      }
    });

    if (cards.some((c) => c.dataset.countKnown !== "1")) {
      countPollTimer = setTimeout(() => pollListCounts(attempt + 1), 1500);
    }
  }

  if ($amazonListsRefresh) {
    $amazonListsRefresh.addEventListener("click", () => {
      amazonListsLoaded = false;
      withLoading($amazonListsRefresh, () => loadAmazonLists(true));
    });
  }

  if ($amazonLists) {
    $amazonLists.addEventListener("click", async (e) => {
      const btn = e.target.closest(
        'button[data-action="toggle-amazon-list"], button[data-action="load-amazon-list-cart"]'
      );
      const li = (btn || e.target).closest("li.mc-amazon-list-card");
      if (!li) return;

      // "View on Amazon": navigate the existing Amazon tab in place instead of
      // letting the anchor open a new tab. Handled before the lock check so it
      // works for locked carts too (opening the real list stays allowed).
      const openLink = e.target.closest(".mc-amazon-list-open");
      if (openLink) {
        e.preventDefault();
        openInActiveTab(openLink.href);
        return;
      }

      // Locked (free-tier over-limit) cart: any interaction except the
      // View-on-Amazon link opens the paywall. Amazon functionality (opening
      // the real list) stays available.
      if (li.dataset.locked === "1") {
        const nameEl = li.querySelector(".mc-amazon-list-name");
        openPaywall("limit", {
          lockedNames: nameEl ? [nameEl.textContent] : [],
        });
        return;
      }

      // Click anywhere on the card body toggles expand/collapse — but not on
      // the View-on-Amazon link, the add-all icon, or item-tile controls.
      if (!btn) {
        if (e.target.closest("a, button, .mc-item-thumbs, .mc-qty-pop")) return;
        const toggle = li.querySelector('[data-action="toggle-amazon-list"]');
        const isExpanded = toggle.getAttribute("aria-expanded") === "true";
        if (isExpanded) {
          setAmazonListExpanded(li, false);
          return;
        }
        setAmazonListExpanded(li, true);
        await withLoading(toggle, () => ensureAmazonListItems(li));
        return;
      }

      const action = btn.dataset.action;

      if (action === "toggle-amazon-list") {
        const isExpanded = btn.getAttribute("aria-expanded") === "true";
        if (isExpanded) {
          setAmazonListExpanded(li, false);
          return;
        }
        setAmazonListExpanded(li, true);
        await withLoading(btn, () => ensureAmazonListItems(li));
        return;
      }

      const list = await ensureAmazonListItems(li);
      if (!list || !list.items.length) return;
      const availableItems = list.items.filter((item) => item.unavailable !== true);
      const unavailableCount = list.items.length - availableItems.length;
      if (!availableItems.length) {
        toast(t("popup_err_noAvailableItemsToAdd"), "error");
        return;
      }
      const name = li.querySelector(".mc-amazon-list-name").textContent.trim();
      const ok = await confirmDialog({
        title: t("popup_confirm_sendToCart_title"),
        message:
          t("popup_confirm_sendToCart_message", [itemCountText(availableItems.length), name]) +
          (unavailableCount
            ? " " + t("popup_confirm_sendToCart_unavailableNote", [itemCountText(unavailableCount)])
            : ""),
        okLabel: t("popup_action_addAll"),
      });
      if (!ok) return;
      await withLoading(btn, async () => {
        const res = await send({
          type: "MC_WISHLIST_ADD_ALL",
          items: availableItems,
          host: list.host || li.dataset.host,
          listId: li.dataset.listId,
        });
        if (res.ok) {
          toast(t("popup_toast_addingToCart", [itemCountText(availableItems.length)]));
          if (!IS_PANEL_SURFACE) setTimeout(() => window.close(), 1200);
        } else {
          toast(res.error || t("popup_err_addListToCartFailed"), "error");
        }
      });
    });
  }

  // ---- Combine bar / modal wiring ----------------------------------------

  $createNew.addEventListener("click", async () => {
    // If the user is mid-Merge selection, exit it first so the new cart
    // doesn't pop up wearing a checkbox.
    if (combineState.active) setCombineMode(false);

    const name = await promptDialog({
      title: t("popup_prompt_createNewCart_title"),
      placeholder: t("popup_save_input_placeholder"),
      okLabel: t("popup_action_create"),
    });
    if (name == null) return; // user cancelled
    withLoading($createNew, async () => {
      const res = await send({ type: "MC_CREATE_EMPTY_CART", name });
      if (res.ok) {
        toast(t("popup_toast_created", [name]));
        await refresh();
      } else if (!handleEntitlementError(res)) {
        toast(res.error || t("popup_err_createCartFailed"), "error");
      }
    });
  });

  $combineBtn.addEventListener("click", () => {
    setCombineMode(!combineState.active);
  });

  $combineCancel.addEventListener("click", () => {
    setCombineMode(false);
  });

  $combineContinue.addEventListener("click", () => {
    openCombineModal();
  });

  $combineModal.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === "modal-cancel") {
      closeCombineModal();
      return;
    }
    if (action === "combine-go") {
      const direction = btn.dataset.direction;
      const idA = $combineModal.dataset.cartA;
      const idB = $combineModal.dataset.cartB;
      // "a-to-b" = source A goes INTO target B (A is consumed)
      const sourceId = direction === "a-to-b" ? idA : idB;
      const targetId = direction === "a-to-b" ? idB : idA;
      performCombine(sourceId, targetId);
    }
  });

  $moveModal.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === "move-cancel") {
      closeMoveModal();
      return;
    }
    if (action === "move-create") {
      createMoveDestinationAndMove();
      return;
    }
    if (action === "move-go") {
      const sourceId = $moveModal.dataset.sourceId;
      const asin = $moveModal.dataset.asin;
      const targetId = btn.dataset.targetId;
      if (sourceId && targetId && asin) performMove(sourceId, targetId, asin);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!$qtyPop.hidden) {
      closeQtyPop();
      return;
    }
    if (!$paywallModal.hidden) {
      closePaywall();
      return;
    }
    if (!$moveModal.hidden) {
      closeMoveModal();
      return;
    }
    if (!$combineModal.hidden) {
      closeCombineModal();
    }
  });

  // ---- Debug panel -------------------------------------------------------

  $diagnose.addEventListener("click", () => {
    $debugOutput.textContent = "Running diagnostics — navigating to cart page…";
    withLoading($diagnose, async () => {
      const res = await send({ type: "MC_DIAGNOSE_CART" });
      if (res.ok && res.report) {
        const r = res.report;
          const lines = [
            `URL: ${r.url}`,
            `sawCartSurface: ${r.sawCartSurface}`,
            `ewcPresent: ${r.ewcPresent}`,
            `ewcTotalQuantity: ${r.ewcTotalQuantity}`,
            `remainingCount: ${r.remainingCount}`,
            ``,
          `--- Scopes found (${r.scopesFound.length}) ---`,
          ...r.scopesFound.map(
            (s) => `  <${s.tag}> id="${s.id}" cls="${s.cls}" children=${s.children}`
          ),
          ``,
          `--- Active rows (${r.activeRowsFound}) ---`,
          ...r.rows.map(
            (row) =>
              `  ASIN=${row.asin} itemtype=${row.itemtype} cls="${row.cls}" SFL=${row.isSFL} deleted=${row.isDeleted}\n` +
              `    deleteFound=${row.deleteFound} ${formatDebugControl(row.delete)}`
          ),
          ``,
          `--- All data-asin elements on page (${r.allAsinRows.length}) ---`,
          ...r.allAsinRows.map(
            (row) =>
              `  ASIN=${row.asin} itemtype=${row.itemtype} inScopes=${row.inScopes} SFL=${row.isSFL} deleted=${row.isDeleted}`
          ),
        ];
        $debugOutput.textContent = lines.join("\n");
      } else {
        $debugOutput.textContent = `Error: ${(res && res.error) || "No response"}`;
      }
    });
  });

  // ---- Debug: entitlement controls --------------------------------------
  //
  // DEVELOPER-ONLY, and stripped from production builds. The preset buttons
  // below forge an entitlement straight into chrome.storage.local, which is a
  // premium bypass — so scripts/build-zip.sh deletes everything between the
  // debug-entitlement strip markers (here and in popup.html) when packaging
  // the Chrome Web Store zip. Keep all entitlement-mutating code inside those
  // markers. The dev unlock only hides this from normal users; it is NOT a
  // security boundary, since anyone can read the source.

  const DEV_FLAG_KEY = "mc.dev.v1";
  const ENT_KEY = "mc.entitlement.v1";
  // Pins the forced entitlement so the SW's ExtPay/StoreKit sync won't revert
  // it (see DEV_ENT_LOCK_KEY in src/background/index.js). Set whenever a debug
  // preset or the flip hotkey forces a tier; cleared by "Unlock (use real)".
  const DEV_ENT_LOCK_KEY = "mc.dev.entlock.v1";

  /* MC_DEBUG_ENT_START */
  const DAY_MS = 86400000;

  function entPresets(now) {
    return {
      premium: {
        tier: "premium",
        premiumUntil: now + 365 * DAY_MS,
        autoRenew: true,
        source: "dev",
        lastChecked: now,
      },
      "premium-warn": {
        // Premium, 5 days from expiry, auto-renew off → triggers warning paths.
        tier: "premium",
        premiumUntil: now + 5 * DAY_MS,
        autoRenew: false,
        source: "dev",
        lastChecked: now,
      },
      lapsed: {
        // Was premium, expired yesterday → top-N editable, rest read-only.
        tier: "premium",
        premiumUntil: now - 1 * DAY_MS,
        autoRenew: false,
        source: "dev",
        lastChecked: now,
      },
      free: {
        tier: "free",
        premiumUntil: null,
        autoRenew: false,
        source: null,
        lastChecked: now,
      },
    };
  }
  /* MC_DEBUG_ENT_END */

  function formatEntForDisplay(ent) {
    if (!ent) return "(none)";
    const lifetime = ent.tier === "premium" && ent.premiumUntil == null;
    const until = lifetime
      ? "lifetime"
      : ent.premiumUntil
      ? new Date(ent.premiumUntil).toISOString().slice(0, 10)
      : "—";
    const now = Date.now();
    const expired = ent.premiumUntil != null && ent.premiumUntil < now;
    const status =
      ent.tier === "premium" && !expired
        ? "active"
        : ent.tier === "premium" && expired
        ? "LAPSED"
        : "free";
    return [
      `tier:        ${ent.tier || "free"} (${status})`,
      `premiumUntil:${until}`,
      `autoRenew:   ${ent.autoRenew ? "yes" : "no"}`,
      `source:      ${ent.source || "—"}`,
    ].join("\n");
  }

  async function refreshDebugEntDisplay() {
    if (!$debugEntState) return;
    try {
      const got = await chrome.storage.local.get([ENT_KEY, DEV_ENT_LOCK_KEY]);
      const locked = got[DEV_ENT_LOCK_KEY] === true;
      $debugEntState.textContent =
        formatEntForDisplay(got[ENT_KEY]) +
        `\nlock:        ${locked ? "ON (dev-pinned)" : "off"}`;
    } catch (e) {
      $debugEntState.textContent = `error: ${e.message}`;
    }
  }

  async function setDebugPanelVisible(visible) {
    if (!$debugPanel) return;
    $debugPanel.hidden = !visible;
    if (visible) $debugPanel.open = true;
    devModeEnabled = !!visible;
    try {
      await chrome.storage.local.set({ [DEV_FLAG_KEY]: !!visible });
    } catch (_) {}
    if (visible) refreshDebugEntDisplay();
  }

  async function loadDebugPanelVisibility() {
    try {
      const got = await chrome.storage.local.get(DEV_FLAG_KEY);
      const on = got[DEV_FLAG_KEY] === true;
      devModeEnabled = on;
      if (on && $debugPanel) {
        $debugPanel.hidden = false;
        refreshDebugEntDisplay();
      }
    } catch (_) {}
  }

  // Ctrl+Alt+D toggles the debug panel + persists. (Chrome eats Cmd+Shift+D
  // on Mac for "Bookmark all tabs", so we avoid that combo.)
  // Production users never trigger this — gated on devModeEnabled, which is
  // only true if `mc.dev.v1` was already set in chrome.storage.local.
  document.addEventListener("keydown", (e) => {
    if (!devModeEnabled) return;
    const isToggle =
      (e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === "d";
    if (!isToggle) return;
    e.preventDefault();
    const isHidden = !$debugPanel || $debugPanel.hidden;
    setDebugPanelVisible(isHidden);
  });

  // Backup affordance: click the tagline 5 times within 2s to toggle.
  // Same dev-mode gate as the keyboard shortcut.
  (function attachTaglineUnlock() {
    const tagline = document.querySelector(".mc-tag");
    if (!tagline) return;
    let clicks = 0;
    let firstAt = 0;
    tagline.style.cursor = "default";
    tagline.addEventListener("click", () => {
      if (!devModeEnabled) return;
      const now = Date.now();
      if (now - firstAt > 2000) {
        clicks = 0;
        firstAt = now;
      }
      clicks += 1;
      if (clicks >= 5) {
        clicks = 0;
        const isHidden = !$debugPanel || $debugPanel.hidden;
        setDebugPanelVisible(isHidden);
        toast(isHidden ? "Debug menu on" : "Debug menu off", "ok");
      }
    });
  })();

  /* MC_DEBUG_ENT_START */
  // Button delegation inside the debug entitlement section. (Stripped from
  // production builds along with the buttons in popup.html.)
  if ($debugPanel) {
    $debugPanel.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-debug-ent]");
      if (!btn) return;
      const action = btn.dataset.debugEnt;
      const now = Date.now();
      if (action === "reset-dismiss") {
        try {
          await chrome.storage.local.remove(DISMISS_KEY);
          uiDismissed = { tierStrip: null, lapsedBanner: null };
          toast("Dismissed flags cleared", "ok");
          await refresh();
        } catch (err) {
          toast(`Reset failed: ${err.message}`, "error");
        }
        return;
      }
      if (action === "unlock") {
        try {
          await chrome.storage.local.remove(DEV_ENT_LOCK_KEY);
          // Snap the stored entitlement back to the real account.
          await send({ type: "MC_DEV_SYNC_ENTITLEMENT" });
          await refreshDebugEntDisplay();
          await refresh();
          toast("Entitlement unlocked — using real account", "ok");
        } catch (err) {
          toast(`Unlock failed: ${err.message}`, "error");
        }
        return;
      }
      const presets = entPresets(now);
      const next = presets[action];
      if (!next) return;
      try {
        // Pin it so the SW's real-account sync doesn't overwrite the forced
        // state — the whole point for screenshots/video.
        await chrome.storage.local.set({
          [ENT_KEY]: next,
          [DEV_ENT_LOCK_KEY]: true,
        });
        // Reset dismissed UI on entitlement state change so banners come back.
        uiDismissed = { tierStrip: null, lapsedBanner: null };
        await chrome.storage.local.set({
          [DISMISS_KEY]: uiDismissed,
        });
        await refreshDebugEntDisplay();
        await refresh();
        toast(`Entitlement → ${action} (locked)`, "ok");
      } catch (err) {
        toast(`Failed: ${err.message}`, "error");
      }
    });
  }

  // Secret fast toggle: Ctrl/Cmd+Alt+P flips Premium ⇄ Free instantly and
  // pins it (lock on), without opening the debug panel — so screenshots and
  // video stay clean. Same dev-mode gate as Ctrl+Alt+D; e.code keeps it
  // working regardless of macOS Option-key remapping.
  document.addEventListener("keydown", async (e) => {
    if (!devModeEnabled) return;
    const isFlip =
      (e.ctrlKey || e.metaKey) && e.altKey && e.code === "KeyP";
    if (!isFlip) return;
    e.preventDefault();
    try {
      const got = await chrome.storage.local.get(ENT_KEY);
      const cur = got[ENT_KEY];
      const premiumNow =
        cur &&
        cur.tier === "premium" &&
        (cur.premiumUntil == null || cur.premiumUntil > Date.now());
      const target = premiumNow ? "free" : "premium";
      const next = entPresets(Date.now())[target];
      await chrome.storage.local.set({
        [ENT_KEY]: next,
        [DEV_ENT_LOCK_KEY]: true,
      });
      uiDismissed = { tierStrip: null, lapsedBanner: null };
      await chrome.storage.local.set({ [DISMISS_KEY]: uiDismissed });
      await refreshDebugEntDisplay();
      await refresh();
      toast(`Entitlement → ${target} (locked)`, "ok");
    } catch (err) {
      toast(`Flip failed: ${err.message}`, "error");
    }
  });
  /* MC_DEBUG_ENT_END */

  // ---- Dev backup / restore ----------------------------------------------
  // Not inside the entitlement strip markers: this ships (dev-gated behind the
  // Debug panel) and is the seed of a future user-facing "move my carts"
  // feature. Export snapshots storage + every Amazon list's items to a JSON
  // file; restore recreates custom lists on Amazon from such a file.
  const $devExport = document.getElementById("mc-dev-export");
  const $devRestore = document.getElementById("mc-dev-restore");
  const $devRestoreFile = document.getElementById("mc-dev-restore-file");
  const $devBackupState = document.getElementById("mc-dev-backup-state");

  function setBackupState(text) {
    if (!$devBackupState) return;
    $devBackupState.hidden = false;
    $devBackupState.textContent = text;
  }

  if ($devExport) {
    $devExport.addEventListener("click", () => {
      withLoading($devExport, async () => {
        setBackupState("Exporting… reading each list, watch the status window.");
        // Generous timeout: export navigates one Amazon tab per list.
        const res = await send({ type: "MC_DEV_EXPORT_BACKUP" }, 600000);
        if (!res.ok) {
          setBackupState(`Export failed: ${res.error}`);
          toast(res.error || "Export failed", "error");
          return;
        }
        const backup = res.backup;
        const listCount = backup.amazonLists.length;
        const itemCount = backup.amazonLists.reduce(
          (n, l) => n + (l.itemCount || 0),
          0
        );
        const blob = new Blob([JSON.stringify(backup, null, 2)], {
          type: "application/json",
        });
        const url = URL.createObjectURL(blob);
        const ts = new Date()
          .toISOString()
          .replace(/[:T]/g, "-")
          .slice(0, 19);
        const a = document.createElement("a");
        a.href = url;
        a.download = `styx-backup-${ts}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        setBackupState(`Exported ${listCount} list(s), ${itemCount} item(s).`);
        toast(`Backup exported (${listCount} lists)`, "ok");
      });
    });
  }

  if ($devRestore && $devRestoreFile) {
    $devRestore.addEventListener("click", () => $devRestoreFile.click());
    $devRestoreFile.addEventListener("change", async () => {
      const file = $devRestoreFile.files && $devRestoreFile.files[0];
      $devRestoreFile.value = ""; // let the same file be picked again later
      if (!file) return;
      let backup;
      try {
        backup = JSON.parse(await file.text());
      } catch (_e) {
        toast("Could not parse that file", "error");
        return;
      }
      if (
        !backup ||
        backup.app !== "styx-multi-cart" ||
        !Array.isArray(backup.amazonLists)
      ) {
        toast("Not a Styx backup file", "error");
        return;
      }
      const customCount = backup.amazonLists.filter(
        (l) =>
          (l.kind || "custom") === "custom" &&
          Array.isArray(l.items) &&
          l.items.length
      ).length;
      const ok = await confirmDialog({
        title: "Restore backup?",
        message:
          `This recreates ${customCount} custom list(s) on Amazon by driving ` +
          `Add-to-List for every item — slow, and it creates NEW lists ` +
          `(it won't merge into existing ones). Continue?`,
        okLabel: "Restore",
        cancelLabel: "Cancel",
      });
      if (!ok) return;
      withLoading($devRestore, async () => {
        setBackupState("Restoring… watch the status window.");
        // Very generous timeout: restore drives Add-to-List per item.
        const res = await send(
          { type: "MC_DEV_RESTORE_BACKUP", backup },
          1800000
        );
        if (!res.ok) {
          setBackupState(`Restore failed: ${res.error}`);
          toast(res.error || "Restore failed", "error");
          return;
        }
        const failed = res.failures && res.failures.length;
        const summary =
          `Restored ${res.restored}/${res.total} list(s)` +
          (failed ? `, ${res.failures.length} failed` : "");
        setBackupState(summary);
        toast(summary, failed ? "error" : "ok");
        await refresh();
      });
    });
  }

  // Assemble a paste-able diagnostic report: extension version + state
  // snapshot + the cross-context log ring (SW, content scripts, popup). The
  // ring only fills while Developer mode is on, so the support flow is: turn on
  // Developer mode → reproduce the issue → click Copy diagnostic logs.
  async function buildDiagnosticReport() {
    const lines = [];
    let version = "";
    try { version = chrome.runtime.getManifest().version; } catch (_) {}
    lines.push("Styx Multi-Cart — diagnostic report");
    lines.push("Generated: " + new Date().toISOString());
    lines.push("Version: " + version);
    lines.push("Surface: " + (document.documentElement.dataset.surface || "popup"));
    lines.push("User agent: " + navigator.userAgent);
    try {
      const got = await chrome.storage.local.get([
        ENT_KEY,
        "mc.settings.v1",
        "mc.carts.v1",
        DEV_FLAG_KEY,
      ]);
      lines.push("Dev mode: " + (got[DEV_FLAG_KEY] === true));
      lines.push("Entitlement: " + JSON.stringify(got[ENT_KEY] || null));
      lines.push("Settings: " + JSON.stringify(got["mc.settings.v1"] || null));
      const carts = got["mc.carts.v1"];
      const list =
        carts && Array.isArray(carts.carts)
          ? carts.carts
          : Array.isArray(carts)
          ? carts
          : [];
      lines.push("Saved carts: " + list.length);
    } catch (e) {
      lines.push("State snapshot error: " + (e && e.message));
    }
    let entries = [];
    try {
      const resp = await chrome.runtime.sendMessage({ type: "MC_LOG_GET" });
      if (resp && Array.isArray(resp.entries)) entries = resp.entries;
    } catch (e) {
      lines.push("Log fetch error: " + (e && e.message));
    }
    lines.push("");
    lines.push(`--- logs (${entries.length}) ---`);
    for (const en of entries) {
      let t = "";
      try { t = new Date(en.ts).toISOString().slice(11, 23); } catch (_) {}
      lines.push(`${t} [${en.ctx}/${en.level}] ${en.msg}`);
    }
    if (!entries.length) {
      lines.push(
        "(no logs captured yet — keep Developer mode on, reproduce the issue, then copy again)"
      );
    }
    return lines.join("\n");
  }

  if ($copyLogs) {
    $copyLogs.addEventListener("click", async () => {
      try {
        const report = await buildDiagnosticReport();
        await navigator.clipboard.writeText(report);
        toast("Diagnostic logs copied", "ok");
      } catch (e) {
        toast("Copy failed: " + (e && e.message), "error");
      }
    });
  }

  // Keep display in sync if entitlement is mutated externally (e.g. SW console,
  // a completed StoreKit/ExtPay purchase, or a refund). Without this, an
  // already-open popup surface (most importantly the floating in-page modal,
  // whose iframe is created once per page load and never remounted on
  // open/close) would keep showing the entitlement it had at load time until
  // the page was reloaded — so premium wouldn't visibly unlock until the next
  // navigation, easily mistaken for "needs a Safari restart".
  if (chrome.storage && chrome.storage.onChanged) {
    let cartsRefreshTimer = null;
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes["mc.carts.v1"] || changes[ENT_KEY]) {
        clearTimeout(cartsRefreshTimer);
        cartsRefreshTimer = setTimeout(() => {
          refresh();
        }, 50);
      }
      if (changes[ENT_KEY] && $debugPanel && !$debugPanel.hidden) {
        refreshDebugEntDisplay();
      }
    });
  }

  function formatDebugControl(control) {
    if (!control) return "";
    return (
      `tag=${control.tag} name=${control.name} value=${control.value} ` +
      `label=${control.label} action=${control.action} selector=${control.selector} ` +
      `disabled=${control.disabled}\n` +
      `    html=${control.html}`
    );
  }

  // Submit name on Enter.
  $name.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      $save.click();
    }
  });

  // ---- Paywall modal -----------------------------------------------------
  //
  // Two open triggers:
  //   - "limit"   → gate refused a save (FREE_LIMIT_REACHED)
  //   - "cta"     → user clicked an Upgrade button
  //   - "renew"   → user clicked the Renew button on the lapsed banner
  // Different trigger → different headline copy. The plan card itself is
  // identical across triggers.
  //
  // Phase 3 will replace the stub with an ExtensionPay.openPaymentPage() call.

  // Locked-cart names for paywall copy: the cart the user just tapped first,
  // then the other locked carts from the last list snapshot. Names are
  // deduped, trimmed, and truncated so a long list name cannot blow out the
  // modal; at most three are shown, then "and N more".
  function lockedCartNames(context) {
    const fromContext =
      context && Array.isArray(context.lockedNames) ? context.lockedNames : [];
    const fromSnapshot = amazonListsSnapshot
      .filter((list) => list && list.access === "locked")
      .map((list) => list.name);
    const seen = new Set();
    const names = [];
    for (const raw of [...fromContext, ...fromSnapshot]) {
      const name = String(raw || "").trim().replace(/\s+/g, " ");
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      names.push(name.length > 48 ? `${name.slice(0, 47)}…` : name);
    }
    return names;
  }

  function formatLockedCartNames(names) {
    const shown = names.slice(0, 3).map((name) => `“${name}”`);
    if (names.length > 3) {
      shown.push(t("popup_paywall_andMore", [names.length - 3]));
    }
    return shown.join(", ");
  }

  function openPaywall(trigger, context = {}) {
    const lockedNames = lockedCartNames(context);
    if (trigger === "limit") {
      $paywallTitle.textContent = t("popup_paywall_limitTitle");
      $paywallSub.textContent = lockedNames.length
        ? t("popup_paywall_limitSubLocked", [
            formatLockedCartNames(lockedNames),
          ])
        : context.lockedCount > 0
          ? t("popup_paywall_limitSubCount", [context.lockedCount])
          : t("popup_paywall_limitSub");
    } else if (trigger === "renew") {
      $paywallTitle.textContent = t("popup_paywall_renewTitle");
      $paywallSub.textContent = lockedNames.length
        ? t("popup_paywall_renewSubLocked", [
            formatLockedCartNames(lockedNames),
          ])
        : context.lockedCount > 0
          ? t("popup_paywall_renewSubCount", [context.lockedCount])
          : t("popup_paywall_renewSub");
    } else {
      $paywallTitle.textContent = t("popup_paywall_title");
      $paywallSub.textContent = t("popup_paywall_ctaSub");
    }
    // ExtensionPay is wired; each plan button deep-links its own checkout.
    resetPaywallButtons();

    $paywallModal.hidden = false;
    $paywallModal.removeAttribute("inert");
    // Move focus to "Maybe later" so screen readers announce the modal and
    // an accidental Enter cannot start checkout.
    const closeBtn = $paywallModal.querySelector(
      'button[data-action="paywall-close"]',
    );
    if (closeBtn) closeBtn.focus();
  }

  function closePaywall() {
    const active = document.activeElement;
    if (active && $paywallModal.contains(active)) active.blur();
    $paywallModal.setAttribute("inert", "");
    $paywallModal.hidden = true;
  }

  // Both plan buttons share one paywall handler; the chosen plan is read from
  // each button's data-plan ("annual" | "lifetime") and deep-links that plan's
  // ExtPay checkout. Cache the button refs + their original label markup so we
  // can show a per-button "Opening…" state and restore it on error.
  const $paywallPlanBtns = Array.from(
    $paywallModal.querySelectorAll(".mc-paywall-plan-btn"),
  );
  const paywallBtnOriginalHtml = new Map(
    $paywallPlanBtns.map((b) => [b, b.innerHTML]),
  );

  function resetPaywallButtons() {
    for (const b of $paywallPlanBtns) {
      b.disabled = false;
      b.innerHTML = paywallBtnOriginalHtml.get(b);
      // The cached markup was captured before applyI18n ran, so its label and
      // price spans are empty — re-translate or the buttons render blank.
      applyI18n(b);
    }
  }

  $paywallModal.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === "paywall-close") {
      closePaywall();
    } else if (action === "paywall-upgrade") {
      const plan = btn.dataset.plan || null;

      if (IS_SAFARI) {
        // Safari: hand off to the native host app's App Store purchase. The
        // app writes the entitlement to the shared App Group on success;
        // background.js re-reads it over the native bridge on the next
        // MC_REFRESH_ENTITLEMENT (fired by boot() every time the popup opens).
        launchHostAppPurchase(plan);
        closePaywall();
        return;
      }

      // Open the ExtensionPay-hosted Stripe checkout for the chosen plan in a
      // new tab. The popup closes by Chrome anyway when focus moves; we also
      // call closePaywall so reopening later starts fresh. extpay.onPaid fires
      // in background.js when the user completes checkout and refreshes the
      // entitlement automatically. Disable BOTH buttons during the call so a
      // double-tap can't open two checkout tabs.
      for (const b of $paywallPlanBtns) b.disabled = true;
      btn.textContent = t("popup_paywall_openingCheckout");
      const res = await send({ type: "MC_OPEN_PAYMENT_PAGE", plan });
      if (!res || !res.ok) {
        resetPaywallButtons();
        toast((res && res.error) || t("popup_err_openCheckoutFailed"), "err");
        return;
      }
      closePaywall();
      resetPaywallButtons();
    }
  });

  // ---- Promo code redemption (inside the paywall modal) -------------------
  // Friends-and-family / trial path that grants 90 days of Premium without
  // payment. See background.js → redeemPromoCode for the validation logic;
  // shipped bundle only contains SHA-256 hashes of valid codes.
  const $promoForm = document.getElementById("mc-promo-form");
  const $promoInput = document.getElementById("mc-promo-input");
  const $promoSubmit = document.getElementById("mc-promo-submit");
  const $promoMsg = document.getElementById("mc-promo-msg");

  function setPromoMsg(text, kind) {
    if (!$promoMsg) return;
    $promoMsg.textContent = text || "";
    $promoMsg.classList.toggle("is-ok", kind === "ok");
    $promoMsg.classList.toggle("is-err", kind === "err");
  }

  if ($promoForm) {
    $promoForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const code = ($promoInput.value || "").trim();
      if (!code) {
        setPromoMsg(t("popup_promo_enterCode"), "err");
        return;
      }
      $promoSubmit.disabled = true;
      setPromoMsg(t("popup_promo_checking"));
      const res = await send({ type: "MC_REDEEM_PROMO", code });
      $promoSubmit.disabled = false;
      if (!res || !res.ok) {
        setPromoMsg(
          (res && res.error) || t("popup_promo_genericError"),
          "err",
        );
        return;
      }
      // Success — clear the field, surface a toast, refresh entitlement-driven
      // UI, and close the paywall after a beat so the user reads the message.
      $promoInput.value = "";
      setPromoMsg(t("popup_promo_unlocked90"), "ok");
      toast(t("popup_promo_unlockedToast"), "ok");
      try {
        await refresh();
      } catch (_) {}
      setTimeout(() => {
        closePaywall();
        setPromoMsg("");
      }, 1200);
    });
  }

  $tierUpgrade.addEventListener("click", () => openPaywall("cta"));
  $lapsedRenew.addEventListener("click", () => openPaywall("renew"));

  // ---- Settings modal ------------------------------------------------------
  // Gear icon in the header opens this. Developer mode is intentionally hidden
  // from normal users; typing the unlock code while Settings is open reveals
  // the switch. setDebugPanelVisible() handles the storage side-effects.
  const $settingsToggle = document.getElementById("mc-settings-toggle");
  const $settingsModal = document.getElementById("mc-settings-modal");
  const $settingsDevSection = document.getElementById("mc-settings-dev-section");
  const $devModeToggle = document.getElementById("mc-devmode-toggle");
  const $settingsVersion = document.getElementById("mc-settings-version");
  const DEV_UNLOCK_CODE = "STYXDEV";
  let settingsUnlockBuffer = "";

  function setSettingsDevSectionVisible(visible) {
    if (!$settingsDevSection) return;
    $settingsDevSection.hidden = !visible;
  }

  function openSettings() {
    if (!$settingsModal) return;
    // Reflect current state in case it was changed elsewhere (Ctrl+Alt+D,
    // tagline unlock, another popup instance).
    if ($devModeToggle) $devModeToggle.checked = !!devModeEnabled;
    setSettingsDevSectionVisible(devModeEnabled);
    settingsUnlockBuffer = "";
    // Populate version from manifest.
    if ($settingsVersion) {
      try {
        const v = chrome.runtime.getManifest().version;
        $settingsVersion.textContent = t("popup_settings_versionLabel", [v]);
      } catch (_) {
        $settingsVersion.textContent = "";
      }
    }
    $settingsModal.hidden = false;
    $settingsModal.removeAttribute("inert");
    const closeBtn = $settingsModal.querySelector('[data-action="settings-close"]');
    if (closeBtn) closeBtn.focus();
  }

  function closeSettings() {
    if (!$settingsModal) return;
    const active = document.activeElement;
    if (active && $settingsModal.contains(active)) active.blur();
    $settingsModal.setAttribute("inert", "");
    $settingsModal.hidden = true;
    if (!devModeEnabled) setSettingsDevSectionVisible(false);
    settingsUnlockBuffer = "";
  }

  if ($settingsToggle) {
    $settingsToggle.addEventListener("click", openSettings);
  }

  if ($settingsModal) {
    $settingsModal.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn) return;
      if (btn.dataset.action === "settings-close") closeSettings();
    });
  }

  if ($devModeToggle) {
    $devModeToggle.addEventListener("change", async () => {
      const want = !!$devModeToggle.checked;
      await setDebugPanelVisible(want);
      setSettingsDevSectionVisible(want);
      // The toast confirms the side-effect since the debug panel itself is
      // below the fold of a 600px popup and easy to miss appearing.
      toast(want ? t("popup_toast_devModeOn") : t("popup_toast_devModeOff"), "ok");
    });
  }

  // Close on Escape, matching the rest of the modal patterns in the popup.
  // While Settings is open, typing STYXDEV reveals the Developer switch.
  document.addEventListener("keydown", (e) => {
    const settingsOpen = $settingsModal && !$settingsModal.hidden;
    if (e.key === "Escape") {
      if (settingsOpen) closeSettings();
      return;
    }
    if (!settingsOpen || devModeEnabled) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (typeof e.key !== "string" || e.key.length !== 1) return;
    const ch = e.key.toUpperCase();
    if (!/^[A-Z0-9]$/.test(ch)) return;
    settingsUnlockBuffer = (settingsUnlockBuffer + ch).slice(-DEV_UNLOCK_CODE.length);
    if (settingsUnlockBuffer === DEV_UNLOCK_CODE) {
      setSettingsDevSectionVisible(true);
      if ($devModeToggle) $devModeToggle.focus();
      toast("Developer options unlocked", "ok");
    }
  });

  // ---- Support module ------------------------------------------------------
  // Subtle bottom-right life-buoy. Opens a small popover linking to the GitHub
  // issue tracker and the reporting guide. The "Report a bug" link is built at
  // open-time so we can pre-fill the new-issue body with the extension version
  // and browser string — the two things we always end up asking reporters for.
  const $support = document.getElementById("mc-support");
  const $supportToggle = document.getElementById("mc-support-toggle");
  const $supportPop = document.getElementById("mc-support-pop");
  const $supportReport = document.getElementById("mc-support-report");
  const NEW_ISSUE_URL =
    "https://github.com/AllBallBearings/styx-multi-cart/issues/new";

  function buildReportUrl() {
    let version = "unknown";
    try {
      version = chrome.runtime.getManifest().version;
    } catch (_) {}
    const ua = (navigator && navigator.userAgent) || "unknown";
    const body =
      "**What happened?**\n" +
      "_A clear description of the bug._\n\n" +
      "**Steps to reproduce**\n" +
      "1. \n2. \n3. \n\n" +
      "**What did you expect to happen?**\n\n\n" +
      "**Screenshots**\n" +
      "_If it helps, drag an image in here._\n\n" +
      "---\n" +
      "- Extension version: " +
      version +
      "\n- Browser: " +
      ua +
      "\n";
    return (
      NEW_ISSUE_URL +
      "?labels=bug&body=" +
      encodeURIComponent(body)
    );
  }

  function setSupportOpen(open) {
    if (!$supportToggle || !$supportPop) return;
    if (open && $supportReport) {
      // Refresh the prefilled link each time the menu opens.
      $supportReport.href = buildReportUrl();
    }
    $supportToggle.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) {
      $supportPop.hidden = false;
      $supportPop.removeAttribute("inert");
    } else {
      $supportPop.setAttribute("inert", "");
      $supportPop.hidden = true;
    }
  }

  function isSupportOpen() {
    return !!$supportPop && !$supportPop.hidden;
  }

  if ($supportToggle && $supportPop) {
    $supportToggle.addEventListener("click", (e) => {
      e.stopPropagation();
      setSupportOpen(!isSupportOpen());
    });

    // Clicking a link opens a new tab; close the popover so it isn't left
    // hanging open behind it (matters in the side panel, which stays alive).
    $supportPop.addEventListener("click", (e) => {
      if (e.target.closest("a")) setSupportOpen(false);
    });

    // Dismiss on outside click or Escape, like the other popovers.
    document.addEventListener("click", (e) => {
      if (isSupportOpen() && $support && !$support.contains(e.target)) {
        setSupportOpen(false);
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && isSupportOpen()) {
        setSupportOpen(false);
        $supportToggle.focus();
      }
    });
  }

  // ---- Dismissal persistence -----------------------------------------------

  async function loadDismissed() {
    const result = await chrome.storage.local.get(DISMISS_KEY);
    const stored = result[DISMISS_KEY];
    if (stored && typeof stored === "object") {
      // Migrate legacy boolean shape → timestamp shape on read.
      const migrated = { tierStrip: null, lapsedBanner: null };
      const now = Date.now();
      for (const k of ["tierStrip", "lapsedBanner"]) {
        const v = stored[k];
        if (typeof v === "number") migrated[k] = v;
        else if (v === true) migrated[k] = now;
        else migrated[k] = null;
      }
      uiDismissed = migrated;
    }
  }

  async function snoozeDismissal(key) {
    uiDismissed[key] = Date.now();
    await chrome.storage.local.set({ [DISMISS_KEY]: uiDismissed });
  }

  // Belt-and-suspenders dismiss handling. We bind:
  //  (a) direct listeners on each × button at script-load time, AND
  //  (b) a delegated handler on document (in case the strip/banner is
  //      re-rendered by some future code path that swaps the node).
  // The dismiss function is idempotent — running both is harmless.
  async function dismissSurface(which) {
    if (which === "tierStrip") $tierStrip.hidden = true;
    if (which === "lapsedBanner") $lapsedBanner.hidden = true;
    await snoozeDismissal(which);
  }

  function bindDirectDismiss() {
    const tierBtn = $tierStrip.querySelector(
      "[data-action='dismiss-tier-strip']"
    );
    const lapsedBtn = $lapsedBanner.querySelector(
      "[data-action='dismiss-lapsed-banner']"
    );
    if (tierBtn) {
      tierBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        dismissSurface("tierStrip");
      });
    }
    if (lapsedBtn) {
      lapsedBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        dismissSurface("lapsedBanner");
      });
    }
  }
  bindDirectDismiss();

  // Delegated fallback: catches clicks even if the original × button was
  // somehow detached and re-inserted (e.g. a future innerHTML swap).
  document.addEventListener("click", (e) => {
    const tierX = e.target.closest("[data-action='dismiss-tier-strip']");
    if (tierX) {
      e.preventDefault();
      e.stopPropagation();
      dismissSurface("tierStrip");
      return;
    }
    const lapsedX = e.target.closest("[data-action='dismiss-lapsed-banner']");
    if (lapsedX) {
      e.preventDefault();
      e.stopPropagation();
      dismissSurface("lapsedBanner");
    }
  });

  /**
   * Centralized handler for the gate response codes returned by background.
   * Returns true if a paywall / locked-cart treatment was applied (so the
   * caller knows it doesn't need to fall back to a generic toast).
   */
  function handleEntitlementError(res) {
    if (!res || res.ok) return false;
    if (res.code === "FREE_LIMIT_REACHED") {
      openPaywall("limit");
      return true;
    }
    if (res.code === "PREMIUM_LIMIT_REACHED") {
      // Only reachable via the legacy local-cart path (Amazon-list carts are
      // uncapped on Premium), so don't quote a number the lists path contradicts.
      toast(
        res.error || t("popup_err_premiumLimitReached"),
        "error"
      );
      return true;
    }
    if (res.code === "CART_LOCKED") {
      toast(
        res.error || t("popup_err_cartLocked"),
        "error"
      );
      return true;
    }
    return false;
  }

  // ---- Boot --------------------------------------------------------------

  async function boot() {
    applyI18n(document);
    // <template> content lives in a detached DocumentFragment, so the main
    // applyI18n(document) walk above never reaches it — translate each
    // template's content once here; every future .cloneNode() then carries
    // the resolved text.
    if ($template) applyI18n($template.content);
    if ($amazonListTemplate) applyI18n($amazonListTemplate.content);
    // Tell the in-page modal (observer.js) we actually loaded; it shows an
    // error panel if this never arrives.
    if (IS_FLOATING_SURFACE) {
      try { window.parent.postMessage({ styxPopupReady: true }, "*"); } catch (_e) {}
    }
    // Start the cart load first so a slow/hung storage read (seen in embedded
    // Safari contexts) can never keep the list from loading.
    refresh();
    pollOpStatus();
    scheduleOpPoll();
    loadThemeSetting();
    await Promise.race([
      loadDismissed(),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]);
    loadDebugPanelVisibility();
    loadInterceptSetting();
    loadRelabelSetting();
    loadFabPulseSetting();
    loadSurfaceSetting();
    // Fire-and-forget: ask the background to re-sync entitlement from
    // ExtensionPay. If the user just returned from a successful checkout,
    // the onPaid listener has usually already updated storage before we
    // got here, but this catches edge cases (slow network, tab closed
    // mid-callback). When it returns, re-render entitlement-driven UI.
    send({ type: "MC_REFRESH_ENTITLEMENT" }).then((res) => {
      if (res && res.ok) refresh();
    });
  }

  document.addEventListener("DOMContentLoaded", boot);
  // In case the popup script runs after DOMContentLoaded already fired:
  if (document.readyState !== "loading") {
    boot();
  }
})();
