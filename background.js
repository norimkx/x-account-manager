const STORAGE_KEY = "accounts";

async function ensureStorageInitialized() {
  const { [STORAGE_KEY]: accounts } = await chrome.storage.local.get(STORAGE_KEY);
  if (!accounts) {
    await chrome.storage.local.set({ [STORAGE_KEY]: {} });
  }
}

function updateBadge(accounts) {
  const count = accounts ? Object.keys(accounts).length : 0;
  chrome.action.setBadgeText({ text: count > 0 ? String(count) : "" });
  chrome.action.setBadgeBackgroundColor({ color: "#1d9bf0" });
}

chrome.runtime.onInstalled.addListener(() => {
  ensureStorageInitialized();
});

chrome.runtime.onStartup?.addListener(() => {
  chrome.storage.local.get(STORAGE_KEY).then((res) => updateBadge(res[STORAGE_KEY]));
});

chrome.storage.local.get(STORAGE_KEY).then((res) => updateBadge(res[STORAGE_KEY]));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[STORAGE_KEY]) {
    updateBadge(changes[STORAGE_KEY].newValue);
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "OPEN_VIEWER") {
    chrome.tabs.create({ url: chrome.runtime.getURL("viewer.html") });
  }
});
