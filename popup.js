const STORAGE_KEY = "accounts";
const COLLECTION_ENABLED_KEY = "collectionEnabled";

async function renderStats() {
  const res = await chrome.storage.local.get(STORAGE_KEY);
  const list = Object.values(res[STORAGE_KEY] || {});
  document.getElementById("total-count").textContent = list.length;
  document.getElementById("following-count").textContent = list.filter(
    (a) => a.following
  ).length;
  document.getElementById("followers-count").textContent = list.filter(
    (a) => a.followers
  ).length;
}

async function initCollectionToggle() {
  const res = await chrome.storage.local.get(COLLECTION_ENABLED_KEY);
  const enabled = res[COLLECTION_ENABLED_KEY] !== false; // 未設定時はデフォルト有効
  const toggle = document.getElementById("collection-toggle");
  toggle.checked = enabled;
  toggle.addEventListener("change", () => {
    chrome.storage.local.set({ [COLLECTION_ENABLED_KEY]: toggle.checked });
  });
}

document.getElementById("open-viewer").addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "OPEN_VIEWER" });
  window.close();
});

renderStats();
initCollectionToggle();
