const STORAGE_KEY = "accounts";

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

document.getElementById("open-viewer").addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "OPEN_VIEWER" });
  window.close();
});

renderStats();
