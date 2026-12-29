// AUTHORED-BY Claude Opus 5.6
// Runs in the page before any app script, in place of Capacitor's injected native bridge. The app
// then takes its real native paths (platform checks, plugin headers, promises and events), and
// every plugin call reaches `phone.mjs`, which plays the phone.
(() => {
  if (window.top !== window) return;
  const platform = window.__phonePlatform ?? "android";
  const listeners = new Map();
  let next = 0;
  const method = (name) => ({ name, rtype: name === "addListener" ? "callback" : "promise" });
  const plugin = (name, methods) => ({
    name,
    methods: [...methods, "addListener", "removeListener", "removeAllListeners"].map(method),
  });
  const fail = ({ message, code }) => Object.assign(new Error(message), { code });
  const nativePromise = async (name, prop, options) => {
    if (prop === "removeListener") {
      listeners.delete(options?.callbackId);
      return {};
    }
    const reply = await window.__phoneCall(name, prop, options ?? {});
    if (reply?.error) throw fail(reply.error);
    return reply?.value;
  };
  if (platform === "android") window.androidBridge = { postMessage() {} };
  window.Capacitor = {
    getPlatform: () => platform,
    isNativePlatform: () => true,
    Plugins: {},
    PluginHeaders: [
      plugin("App", ["exitApp", "minimizeApp", "getInfo", "getState", "getLaunchUrl"]),
      plugin("SystemBars", ["setStyle", "show", "hide", "setAnimation"]),
      plugin("Share", ["share", "canShare"]),
      plugin("SuiteAuthSession", ["authenticate", "cancel"]),
      plugin("SuiteFiles", ["pdfBegin", "pdfChunk", "pdfOpen", "pdfClear"]),
      plugin("SuitePush", [
        "status",
        "enable",
        "setTopicMap",
        "silence",
        "sign",
        "activate",
        "disable",
        "scheduleRenewalReminder",
        "consumeLaunchRoute",
      ]),
      plugin("SuiteSecureStore", [
        "takeMigrationNotice",
        "status",
        "get",
        "set",
        "remove",
        "clear",
        "cancel",
        "unlockPreference",
        "setUnlockPreference",
      ]),
      plugin("SuiteShareIntake", ["getPending", "readFile", "acknowledge"]),
      plugin("SuiteShareStaging", ["begin", "append", "finish", "discard"]),
    ],
    nativePromise,
    nativeCallback(name, prop, options, callback) {
      const callbackId = `phone-${++next}`;
      if (prop === "addListener")
        listeners.set(callbackId, { name, event: options.eventName, callback });
      return Promise.resolve(callbackId);
    },
  };
  /** The phone raises a plugin event, such as the back button. False when nothing listens. */
  window.__phoneEmit = (name, event, data) => {
    const matching = [...listeners.values()].filter(
      (listener) => listener.name === name && listener.event === event,
    );
    for (const { callback } of matching) callback(data);
    return matching.length > 0;
  };
})();
