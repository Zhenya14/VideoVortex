(function (global) {
  "use strict";

  const BANNER_ID = "vv-holiday-banner";
  const DISMISSED_PREFIX = "vv_holiday_banner_dismissed_";
  const FIREWORKS_ID = "vv-newyear-fireworks";
  const FIREWORKS_DISMISSED_PREFIX = "vv_newyear_fireworks_dismissed_";
  const BODY_CLASS = "vv-holiday-banner-active";
  const FIREWORK_COLORS = [
    "#fbbf24", "#f472b6", "#7dd3fc", "#4ade80", "#c084fc", "#fb7185", "#ffffff"
  ];

  // Ключ — локальна дата у форматі MM-DD.
  const HOLIDAYS = {
    "12-30": { emoji: "✨", key: "dec30" },
    "12-31": { emoji: "🎆", key: "dec31" },
    "01-01": { emoji: "🎄", key: "jan1" },
    "02-14": { emoji: "💝", key: "feb14" },
    "03-08": { emoji: "🌷", key: "mar8" },
    "05-01": { emoji: "🌿", key: "may1" },
    "05-21": { emoji: "🧵", key: "may21" },
    "08-24": { emoji: "🇺🇦", key: "aug24" }
  };

  let currentBanner = null;
  let currentDateKey = "";
  let refreshHandler = null;
  let fireworksOverlay = null;
  let fireworksTimers = [];

  function pad(value) {
    return String(value).padStart(2, "0");
  }

  function dateKeyFor(dateOrKey) {
    if (typeof dateOrKey === "string" && /^\d{2}-\d{2}$/.test(dateOrKey)) {
      return dateOrKey;
    }
    const isDate = dateOrKey instanceof Date ||
      Object.prototype.toString.call(dateOrKey) === "[object Date]";
    const value = isDate ? dateOrKey : new Date();
    return `${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }

  function dismissalKey(key, date, prefix = DISMISSED_PREFIX) {
    const isDate = date instanceof Date ||
      Object.prototype.toString.call(date) === "[object Date]";
    const year = (isDate ? date : new Date()).getFullYear();
    return `${prefix}${year}-${key}`;
  }

  function wasDismissed(key, date, prefix) {
    try {
      return global.localStorage?.getItem(dismissalKey(key, date, prefix)) === "1";
    } catch (e) {
      return false;
    }
  }

  function markDismissed(key, date, prefix) {
    try {
      global.localStorage?.setItem(dismissalKey(key, date, prefix), "1");
    } catch (e) {}
  }

  function tr(key, fallback) {
    const translated = global.t?.(key);
    return translated && translated !== key ? translated : fallback;
  }

  function formatYear(text) {
    return String(text || "").replace(/\{year\}/g, String(new Date().getFullYear()));
  }

  function syncBannerHeight() {
    if (!currentBanner || !document.body) return;
    // offsetTop/offsetHeight не залежать від transform анімації появи —
    // навігація завжди зміщується від нижнього краю плаваючого банера.
    document.body.style.setProperty(
      "--vv-holiday-banner-h",
      `${Math.ceil(currentBanner.offsetTop + currentBanner.offsetHeight)}px`
    );
  }

  function updateText(holiday, fallbackTitle, fallbackText) {
    if (!currentBanner) return;
    const titleEl = currentBanner.querySelector(".vv-holiday-banner__title");
    const textEl = currentBanner.querySelector(".vv-holiday-banner__text");
    if (titleEl) titleEl.textContent = formatYear(tr(`holiday-${holiday.key}-title`, fallbackTitle));
    if (textEl) textEl.textContent = formatYear(tr(`holiday-${holiday.key}-text`, fallbackText));
    syncBannerHeight();
  }

  function dismiss(options) {
    const keepDismissed = options?.keepDismissed !== false;
    if (currentBanner) {
      if (keepDismissed && currentDateKey) {
        markDismissed(currentDateKey, new Date());
      }
      currentBanner.remove();
      currentBanner = null;
    }
    currentDateKey = "";
    if (document.body) {
      document.body.classList.remove(BODY_CLASS);
      document.body.style.removeProperty("--vv-holiday-banner-h");
    }
  }

  function show(dateOrKey, options) {
    const date = dateOrKey instanceof Date ? dateOrKey : new Date();
    const key = typeof dateOrKey === "string" ? dateOrKey : dateKeyFor(date);
    const holiday = HOLIDAYS[key];
    if (!holiday || typeof document === "undefined" || !document.body) {
      dismiss({ keepDismissed: false });
      return null;
    }

    if (options?.respectDismissal !== false && wasDismissed(key, date)) {
      dismiss({ keepDismissed: false });
      return null;
    }

    dismiss({ keepDismissed: false });
    currentDateKey = key;

    const fallbackTitle = {
      dec30: "Скоро Новий рік!",
      dec31: "Переддень Нового року!",
      jan1: "З Новим {year} роком!",
      feb14: "З Днем закоханих!",
      mar8: "З Міжнародним жіночим днем!",
      may1: "З Днем праці та весни!",
      may21: "З Днем вишиванки!",
      aug24: "З Днем Незалежності України!"
    }[holiday.key];

    const fallbackText = {
      dec30: "Уже зовсім близько свято! Підготуйся до яскравого переддення й зустрічі Нового року разом із VideoVortex ✨",
      dec31: "Сьогодні прощаємося зі старим роком. Нехай завтра принесе радість, мир, натхнення та незабутні моменти з VideoVortex 🎆",
      jan1: "Нехай {year} рік принесе радість, натхнення, нові можливості та незабутні моменти з VideoVortex ❄️",
      feb14: "Нехай поруч завжди будуть рідні й любі, а серце сповнюється теплом і радістю 💝",
      mar8: "Дякуємо за силу, ніжність і натхнення. Нехай цей день дарує квіти, посмішки та гарний настрій 🌷",
      may1: "Нехай весняне тепло супроводжує тебе, а кожна справа приносить задоволення 🌿",
      may21: "Носи свої кольори з гордістю — українська традиція завжди в моді 🧵",
      aug24: "Миру, єдності та яскравого майбутнього нашій країні. Слава Україні! 💙💛"
    }[holiday.key];

    const banner = document.createElement("div");
    banner.id = BANNER_ID;
    banner.className = "vv-holiday-banner";
    banner.setAttribute("role", "status");
    banner.setAttribute("aria-live", "polite");
    banner.dataset.holiday = holiday.key;

    const emoji = document.createElement("span");
    emoji.className = "vv-holiday-banner__emoji";
    emoji.setAttribute("aria-hidden", "true");
    emoji.textContent = holiday.emoji;

    const content = document.createElement("div");
    content.className = "vv-holiday-banner__content";

    const title = document.createElement("strong");
    title.className = "vv-holiday-banner__title";
    title.textContent = formatYear(tr(`holiday-${holiday.key}-title`, fallbackTitle));

    const text = document.createElement("span");
    text.className = "vv-holiday-banner__text";
    text.textContent = formatYear(tr(`holiday-${holiday.key}-text`, fallbackText));

    const close = document.createElement("button");
    close.type = "button";
    close.className = "vv-holiday-banner__close";
    close.textContent = "×";
    close.setAttribute("aria-label", tr("holiday-banner-close", "Закрити банер"));
    close.addEventListener("click", () => dismiss());

    content.append(title, text);
    banner.append(emoji, content, close);

    const navbar = document.querySelector("nav.top-navbar");
    if (navbar && navbar.parentNode) {
      navbar.parentNode.insertBefore(banner, navbar);
    } else {
      document.body.prepend(banner);
    }

    currentBanner = banner;
    document.body.classList.add(BODY_CLASS);
    syncBannerHeight();
    global.requestAnimationFrame?.(syncBannerHeight);
    return banner;
  }

  /* ==========================================
     🎆 NEW YEAR FIREWORKS (1 СІЧНЯ)
     ========================================== */

  function addFireworksTimer(callback, delay) {
    const timer = global.setTimeout(() => {
      fireworksTimers = fireworksTimers.filter((item) => item !== timer);
      callback();
    }, delay);
    fireworksTimers.push(timer);
    return timer;
  }

  function clearFireworksTimers() {
    fireworksTimers.forEach((timer) => global.clearTimeout(timer));
    fireworksTimers = [];
  }

  function spawnFirework(stage) {
    if (!stage.isConnected) return;

    const x = 14 + Math.random() * 72;
    const y = 12 + Math.random() * 52;
    const color = FIREWORK_COLORS[Math.floor(Math.random() * FIREWORK_COLORS.length)];

    const ring = document.createElement("span");
    ring.className = "vv-firework-ring";
    ring.style.left = `${x}%`;
    ring.style.top = `${y}%`;
    ring.style.borderColor = color;
    stage.appendChild(ring);
    addFireworksTimer(() => ring.remove(), 1100);

    const particles = 22;
    for (let i = 0; i < particles; i++) {
      const angle = (Math.PI * 2 * i) / particles + (Math.random() - 0.5) * 0.25;
      const distance = 55 + Math.random() * 85;
      const spark = document.createElement("span");
      spark.className = "vv-firework-spark";
      spark.style.left = `${x}%`;
      spark.style.top = `${y}%`;
      spark.style.setProperty("--dx", `${(Math.cos(angle) * distance).toFixed(1)}px`);
      spark.style.setProperty("--dy", `${(Math.sin(angle) * distance).toFixed(1)}px`);
      spark.style.setProperty("--spark-color", color);
      spark.style.animationDelay = `${(Math.random() * 0.12).toFixed(2)}s`;
      stage.appendChild(spark);
      addFireworksTimer(() => spark.remove(), 1350);
    }
  }

  function onFireworksKeydown(event) {
    if (event.key === "Escape") closeFireworks();
  }

  function closeFireworks(options) {
    if (options?.keepDismissed !== false) {
      markDismissed("01-01", new Date(), FIREWORKS_DISMISSED_PREFIX);
    }
    clearFireworksTimers();
    fireworksOverlay?.remove();
    fireworksOverlay = null;
    document.removeEventListener("keydown", onFireworksKeydown);
  }

  function launchFireworks(options) {
    if (typeof document === "undefined" || !document.body) return null;
    if (options?.respectDismissal !== false &&
        wasDismissed("01-01", new Date(), FIREWORKS_DISMISSED_PREFIX)) {
      return null;
    }

    closeFireworks({ keepDismissed: false });

    const year = String(new Date().getFullYear());
    const titleText = formatYear(tr("fireworks-title", "З Новим {year} роком!"));
    const subtitleText = formatYear(
      tr("fireworks-subtitle", "Нехай небо буде яскравим, а рік — щасливим! ✨")
    );

    const overlay = document.createElement("div");
    overlay.id = FIREWORKS_ID;
    overlay.className = "vv-fireworks-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", titleText);

    const stage = document.createElement("div");
    stage.className = "vv-fireworks-stage";
    stage.setAttribute("aria-hidden", "true");

    const card = document.createElement("div");
    card.className = "vv-fireworks-card";

    const close = document.createElement("button");
    close.type = "button";
    close.className = "vv-fireworks-close";
    close.textContent = "×";
    close.setAttribute("aria-label", tr("fireworks-close", "Закрити"));
    close.addEventListener("click", () => closeFireworks());

    const yearEl = document.createElement("div");
    yearEl.className = "vv-fireworks-year";
    yearEl.textContent = year;

    const title = document.createElement("div");
    title.className = "vv-fireworks-title";
    title.textContent = titleText;

    const subtitle = document.createElement("div");
    subtitle.className = "vv-fireworks-subtitle";
    subtitle.textContent = subtitleText;

    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) closeFireworks();
    });
    document.addEventListener("keydown", onFireworksKeydown);

    card.append(close, yearEl, title, subtitle);
    overlay.append(stage, card);
    document.body.appendChild(overlay);
    fireworksOverlay = overlay;

    const reduced = Boolean(global.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
    if (!reduced) {
      spawnFirework(stage);
      for (let i = 1; i <= 22; i++) {
        addFireworksTimer(() => spawnFirework(stage), i * 650);
      }
    }
    addFireworksTimer(() => closeFireworks(), reduced ? 9000 : 16000);
    return overlay;
  }

  function init() {
    if (typeof document === "undefined" || !document.body) return;

    const key = dateKeyFor(new Date());
    if (HOLIDAYS[key]) {
      show(new Date(), { respectDismissal: true });
    } else {
      dismiss({ keepDismissed: false });
    }

    if (key === "01-01") {
      launchFireworks({ respectDismissal: true });
    }

    if (!refreshHandler) {
      refreshHandler = () => {
        if (currentBanner && currentDateKey) {
          const holiday = HOLIDAYS[currentDateKey];
          if (holiday) {
            const close = currentBanner.querySelector(".vv-holiday-banner__close");
            if (close) close.setAttribute("aria-label", tr("holiday-banner-close", "Закрити банер"));
            const title = currentBanner.querySelector(".vv-holiday-banner__title");
            const text = currentBanner.querySelector(".vv-holiday-banner__text");
            const titleFallback = {
              dec30: "Скоро Новий рік!", dec31: "Переддень Нового року!",
              jan1: "З Новим {year} роком!", feb14: "З Днем закоханих!",
              mar8: "З Міжнародним жіночим днем!", may1: "З Днем праці та весни!",
              may21: "З Днем вишиванки!", aug24: "З Днем Незалежності України!"
            }[holiday.key];
            if (title) title.textContent = formatYear(tr(`holiday-${holiday.key}-title`, titleFallback || title.textContent));
            if (text) text.textContent = formatYear(tr(`holiday-${holiday.key}-text`, text.textContent));
            syncBannerHeight();
          }
        }
        if (fireworksOverlay) {
          const titleText = formatYear(tr("fireworks-title", "З Новим {year} роком!"));
          const title = fireworksOverlay.querySelector(".vv-fireworks-title");
          const subtitle = fireworksOverlay.querySelector(".vv-fireworks-subtitle");
          const close = fireworksOverlay.querySelector(".vv-fireworks-close");
          if (title) title.textContent = titleText;
          if (subtitle) subtitle.textContent = formatYear(tr("fireworks-subtitle", "Нехай небо буде яскравим, а рік — щасливим! ✨"));
          if (close) close.setAttribute("aria-label", tr("fireworks-close", "Закрити"));
          fireworksOverlay.setAttribute("aria-label", titleText);
        }
      };
      global.VVBus?.on?.("i18n:updated", refreshHandler);
    }

    global.addEventListener?.("resize", syncBannerHeight, { passive: true });
  }

  global.VVHolidayBanner = {
    init,
    show,
    dismiss,
    launchFireworks,
    closeFireworks,
    dateKeyFor,
    holidayForDate: (date) => HOLIDAYS[dateKeyFor(date)] || null,
    HOLIDAYS
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})(window);
