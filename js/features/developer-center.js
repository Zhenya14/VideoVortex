(function (global) {
  "use strict";

  /* ==========================================
     🛠 VideoVortex — DEVELOPER CENTER POLISH
     System diagnostics, error logger, cache & export
     ========================================== */

  const MAX_ERRORS = 100;
  const developerErrors = [];
  const lastStatus = {
    internet: null,
    database: null,
    auth: null,
    storage: null
  };

  function toast(message, type = "info") {
    if (typeof global.VV?.showToast === "function") {
      global.VV.showToast(message, type);
    } else {
      console.log("[VideoVortex DEV]", message);
    }
  }

  function setStatus(id, text, tone = "pending") {
    const element = document.getElementById(id);
    if (!element) return;
    element.textContent = text;
    element.className =
      tone === "ok"
        ? "vv-dev-ok"
        : tone === "warn"
        ? "vv-dev-warn"
        : tone === "error"
        ? "vv-dev-error"
        : "vv-dev-pending";
  }

  function recordError(entry) {
    developerErrors.push(entry);
    if (developerErrors.length > MAX_ERRORS) developerErrors.shift();
  }

  global.addEventListener("error", (event) => {
    recordError({
      message: event.message,
      file: event.filename,
      line: event.lineno,
      time: new Date().toLocaleString()
    });
  });

  global.addEventListener("unhandledrejection", (event) => {
    recordError({
      message: String(event.reason),
      file: "Promise",
      line: "-",
      time: new Date().toLocaleString()
    });
  });

  function checkInternetStatus() {
    const online = global.navigator.onLine !== false;
    lastStatus.internet = online;
    setStatus("dev-internet", online ? "Online" : "Offline", online ? "ok" : "error");
    return online;
  }

  async function checkDatabaseStatus() {
    const db = global.db;
    if (!db) {
      lastStatus.database = false;
      setStatus("dev-database", "Unavailable", "error");
      return false;
    }
    try {
      const snapshot = await db.ref(".info/connected").once("value");
      const connected = snapshot.val() === true;
      lastStatus.database = connected;
      setStatus(
        "dev-database",
        connected ? "Connected" : "Disconnected",
        connected ? "ok" : "error"
      );
      return connected;
    } catch (error) {
      lastStatus.database = false;
      setStatus("dev-database", "Error", "error");
      return false;
    }
  }

  function checkAuthStatus() {
    const user = global.auth?.currentUser || global.VVState?.currentUser;
    lastStatus.auth = Boolean(user);
    setStatus(
      "dev-auth",
      user ? "Authenticated" : "Not logged in",
      user ? "ok" : "warn"
    );
    return Boolean(user);
  }

  async function checkStorageStatus() {
    const storage = global.storage;
    if (!storage) {
      lastStatus.storage = false;
      setStatus("dev-storage", "Unavailable", "error");
      return false;
    }
    try {
      await storage.ref().child(".developer-check").getMetadata();
      lastStatus.storage = true;
      setStatus("dev-storage", "Connected", "ok");
      return true;
    } catch (error) {
      if (error?.code === "storage/object-not-found") {
        lastStatus.storage = true;
        setStatus("dev-storage", "Connected", "ok");
        return true;
      }
      lastStatus.storage = false;
      setStatus("dev-storage", "Unavailable / Restricted", "error");
      return false;
    }
  }

  async function runDiagnostics({ silent = false } = {}) {
    checkInternetStatus();
    checkAuthStatus();
    await Promise.all([checkDatabaseStatus(), checkStorageStatus()]);
    if (!silent) toast("Діагностику завершено", "success");
  }

  function showSystemInfo() {
    const version = global.VVUpdate?.APP_VERSION || "9.0.0 beta";
    const info = [
      `VideoVortex ${version}`,
      `Platform: ${global.navigator.platform || "—"}`,
      `Browser: ${global.navigator.userAgent || "—"}`,
      `Language: ${global.navigator.language || "—"}`,
      `Online: ${global.navigator.onLine}`,
      `Screen: ${global.screen?.width || 0}x${global.screen?.height || 0}`
    ];
    console.log("[VideoVortex DEV] System Info:\n" + info.join("\n"));
    toast(info.join(" | "), "info");
  }

  function showErrorLog() {
    if (!developerErrors.length) {
      toast("Помилок не зафіксовано", "success");
      return;
    }
    console.table(developerErrors);
    toast(`Знайдено помилок: ${developerErrors.length}`, "error");
  }

  async function clearVVCache() {
    try {
      if ("caches" in global) {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      }
      toast("Кеш очищено", "success");
    } catch (error) {
      console.error(error);
      toast("Не вдалося очистити кеш", "error");
    }
  }

  async function copyDiagnostics() {
    const report = {
      version: global.VVUpdate?.APP_VERSION || "9.0.0 beta",
      online: global.navigator.onLine,
      authenticated: Boolean(global.auth?.currentUser || global.VVState?.currentUser),
      statuses: { ...lastStatus },
      errors: developerErrors.slice(),
      date: new Date().toISOString()
    };
    const text = JSON.stringify(report, null, 2);
    try {
      if (global.navigator.clipboard?.writeText) {
        await global.navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        area.remove();
      }
      toast("Звіт скопійовано", "success");
    } catch (error) {
      console.error(error);
      console.log("[VideoVortex DEV] Diagnostics:", text);
      toast("Не вдалося скопіювати звіт", "error");
    }
  }

  function bind() {
    if (bind.done) return;
    bind.done = true;

    document.getElementById("dev-run-diagnostics-btn")?.addEventListener("click", () => {
      void runDiagnostics();
    });
    document.getElementById("dev-system-info-btn")?.addEventListener("click", showSystemInfo);
    document.getElementById("dev-error-log-btn")?.addEventListener("click", showErrorLog);
    document.getElementById("dev-cache-btn")?.addEventListener("click", () => {
      void clearVVCache();
    });
    document.getElementById("dev-export-diagnostics-btn")?.addEventListener("click", () => {
      void copyDiagnostics();
    });

    global.addEventListener("online", checkInternetStatus);
    global.addEventListener("offline", checkInternetStatus);
  }

  function init() {
    bind();
    checkInternetStatus();
    checkAuthStatus();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }

  global.VVDeveloperCenter = {
    init,
    runDiagnostics,
    checkInternetStatus,
    checkDatabaseStatus,
    checkAuthStatus,
    checkStorageStatus,
    showSystemInfo,
    showErrorLog,
    clearVVCache,
    copyDiagnostics,
    developerErrors
  };
})(window);
