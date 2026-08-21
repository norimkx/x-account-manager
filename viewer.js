const STORAGE_KEY = "accounts";
const COLUMN_ORDER_KEY = "columnOrder";
const FIXED_KEYS = new Set(["uid", "username", "icon", "following", "followers", "updatedAt"]);
const META_KEYS = new Set(["uid", "username", "icon", "updatedAt"]);
// アイコン・フォロー中・フォロワーは常にこの並びで固定表示 (ドラッグ対象外)
const FIXED_DISPLAY_COLUMNS = ["icon", "uid", "username", "following", "followers"];

let accounts = {};
let dynamicListKeys = [];
let listColumnOrder = []; // リスト列のみの表示順 (ドラッグで並び替え可能)

function escapeHtml(str) {
  return String(str).replace(
    /[&<>"']/g,
    (ch) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[ch]
  );
}

async function loadAccounts() {
  const res = await chrome.storage.local.get([STORAGE_KEY, COLUMN_ORDER_KEY]);
  accounts = res[STORAGE_KEY] || {};
  listColumnOrder = res[COLUMN_ORDER_KEY] || [];
  computeDynamicColumns();
  syncColumnOrder();
  populateFilterOptions();
  renderDeleteOptions();
  render();
}

function computeDynamicColumns() {
  const keys = new Set();
  Object.values(accounts).forEach((acc) => {
    Object.keys(acc).forEach((k) => {
      if (!FIXED_KEYS.has(k)) keys.add(k);
    });
  });
  dynamicListKeys = Array.from(keys).sort();
}

// 保存済みの表示順を尊重しつつ、新しく見つかったリスト列を末尾に追加し、
// 既に存在しなくなったリスト列を取り除く (following/followers/uid/username は対象外)
function syncColumnOrder() {
  const valid = new Set(dynamicListKeys);
  listColumnOrder = listColumnOrder.filter((c) => valid.has(c));
  dynamicListKeys.forEach((c) => {
    if (!listColumnOrder.includes(c)) listColumnOrder.push(c);
  });
}

function persistColumnOrder() {
  chrome.storage.local.set({ [COLUMN_ORDER_KEY]: listColumnOrder });
}

function populateFilterOptions() {
  const select = document.getElementById("filter");
  const current = select.value;
  const opts = [
    { value: "all", label: "すべて" },
    { value: "following", label: "フォロー中" },
    { value: "followers", label: "フォロワー" },
    { value: "mutual", label: "相互フォロー (FF)" },
    ...dynamicListKeys.map((k) => ({ value: `list:${k}`, label: `リスト: ${k}` })),
  ];
  select.innerHTML = opts
    .map((o) => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`)
    .join("");
  if ([...select.options].some((o) => o.value === current)) select.value = current;
}

function getFilteredAccounts() {
  const query = document.getElementById("search").value.trim().toLowerCase();
  const filter = document.getElementById("filter").value;
  return Object.values(accounts).filter((acc) => {
    if (query) {
      const hay = `${acc.uid || ""} ${acc.username || ""}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    if (filter === "all" || !filter) return true;
    if (filter === "following") return !!acc.following;
    if (filter === "followers") return !!acc.followers;
    if (filter === "mutual") return !!acc.following && !!acc.followers;
    if (filter.startsWith("list:")) return !!acc[filter.slice(5)];
    return true;
  });
}

function columnLabel(c) {
  if (c === "icon") return "";
  if (c === "uid") return "UID";
  if (c === "username") return "ユーザー名";
  if (c === "following") return `フォロー中 (${countByCategory("following")})`;
  if (c === "followers") return `フォロワー (${countByCategory("followers")})`;
  return `${c} (${countByCategory(c)})`;
}

function getColumns() {
  return [...FIXED_DISPLAY_COLUMNS, ...listColumnOrder];
}

// 列幅を colgroup で固定するためのクラス (table-layout: fixed と組み合わせて
// 長いユーザー名で表全体が間延びするのを防ぎ、横スクロールなしに収める)
function columnClass(c) {
  if (c === "icon") return "col-icon";
  if (c === "uid") return "col-uid";
  if (c === "username") return "col-username";
  return "col-check"; // following / followers / リスト列
}

function renderColgroup() {
  const colgroup = document.getElementById("table-colgroup");
  const widths = {
    icon: "44px",
    uid: "140px",
    username: "", // 指定なし = 残りの幅を担う
    check: "84px",
  };
  colgroup.innerHTML = getColumns()
    .map((c) => {
      const w = widths[columnClass(c).replace("col-", "")];
      return w ? `<col style="width:${w}" />` : "<col />";
    })
    .join("");
}

function renderHead() {
  const tr = document.getElementById("table-head");
  tr.innerHTML = getColumns()
    .map((c) => {
      const isListColumn = !FIXED_DISPLAY_COLUMNS.includes(c);
      const label = columnLabel(c);
      const title = isListColumn ? "ドラッグしてリスト列の順序を変更" : label;
      const dragAttr = isListColumn ? ` draggable="true" data-col="${escapeHtml(c)}"` : "";
      return `<th class="${columnClass(c)}"${dragAttr} title="${escapeHtml(
        title
      )}">${escapeHtml(label)}</th>`;
    })
    .join("");
  attachHeaderDragHandlers();
}

let dragSrcCol = null;

function attachHeaderDragHandlers() {
  const ths = document.querySelectorAll('#table-head th[draggable="true"]');
  ths.forEach((th) => {
    th.addEventListener("dragstart", () => {
      dragSrcCol = th.dataset.col;
      th.classList.add("dragging");
    });
    th.addEventListener("dragend", () => {
      th.classList.remove("dragging");
      dragSrcCol = null;
    });
    th.addEventListener("dragover", (e) => {
      e.preventDefault();
    });
    th.addEventListener("drop", (e) => {
      e.preventDefault();
      const targetCol = th.dataset.col;
      if (!dragSrcCol || dragSrcCol === targetCol) return;
      reorderColumn(dragSrcCol, targetCol);
    });
  });
}

function reorderColumn(srcCol, targetCol) {
  const srcIdx = listColumnOrder.indexOf(srcCol);
  const targetIdx = listColumnOrder.indexOf(targetCol);
  if (srcIdx === -1 || targetIdx === -1) return;
  listColumnOrder.splice(srcIdx, 1);
  listColumnOrder.splice(targetIdx, 0, srcCol);
  persistColumnOrder();
  render();
}

// デフォルトの並び順: リスト列 (表示順の左から。desc・チェック付きが上)
// → フォロー中 → フォロワー → UID
function compareAccounts(a, b) {
  for (const key of listColumnOrder) {
    const diff = (b[key] ? 1 : 0) - (a[key] ? 1 : 0);
    if (diff !== 0) return diff;
  }
  const followingDiff = (b.following ? 1 : 0) - (a.following ? 1 : 0);
  if (followingDiff !== 0) return followingDiff;
  const followersDiff = (b.followers ? 1 : 0) - (a.followers ? 1 : 0);
  if (followersDiff !== 0) return followersDiff;
  return (a.uid || "").localeCompare(b.uid || "");
}

function renderBody() {
  const list = getFilteredAccounts().sort(compareAccounts);
  const tbody = document.getElementById("table-body");
  const emptyState = document.getElementById("empty-state");
  const columns = getColumns();

  if (list.length === 0) {
    tbody.innerHTML = "";
    emptyState.hidden = false;
    return;
  }
  emptyState.hidden = true;

  tbody.innerHTML = list
    .map((acc) => {
      const cells = columns.map((c) => {
        if (c === "icon") {
          return acc.icon
            ? `<td class="icon-cell"><img class="avatar" src="${escapeHtml(
                acc.icon
              )}" alt="" loading="lazy" referrerpolicy="no-referrer" /></td>`
            : `<td class="icon-cell"><span class="avatar avatar-placeholder"></span></td>`;
        }
        if (c === "uid") {
          const handle = String(acc.uid || "").replace(/^@/, "");
          const url = `https://x.com/${encodeURIComponent(handle)}`;
          return `<td class="col-uid" title="${escapeHtml(
            acc.uid || ""
          )}"><a href="${url}" target="_blank" rel="noopener noreferrer">${escapeHtml(
            acc.uid || ""
          )}</a></td>`;
        }
        if (c === "username") {
          return `<td class="col-username" title="${escapeHtml(
            acc.username || ""
          )}">${escapeHtml(acc.username || "")}</td>`;
        }
        return `<td class="check-cell">${acc[c] ? "✓" : ""}</td>`;
      });
      return `<tr>${cells.join("")}</tr>`;
    })
    .join("");

  tbody.querySelectorAll("img.avatar").forEach((img) => {
    img.addEventListener("error", () => {
      img.replaceWith(Object.assign(document.createElement("span"), {
        className: "avatar avatar-placeholder",
      }));
    });
  });
}

function countByCategory(key) {
  return Object.values(accounts).filter((acc) => !!acc[key]).length;
}

function renderDeleteOptions() {
  const container = document.getElementById("delete-options");
  const categories = [
    { key: "following", label: "フォロー中" },
    { key: "followers", label: "フォロワー" },
    ...dynamicListKeys.map((k) => ({ key: k, label: `リスト: ${k}` })),
  ];

  const allHtml = `
    <label class="delete-option delete-option-all">
      <input type="checkbox" value="__all__" data-role="all" />
      全件 (${Object.values(accounts).length}件)
    </label>
  `;
  const categoryHtml = categories
    .map(
      (c) => `
        <label class="delete-option">
          <input type="checkbox" value="${escapeHtml(c.key)}" data-role="category" />
          ${escapeHtml(c.label)} (${countByCategory(c.key)}件)
        </label>
      `
    )
    .join("");

  container.innerHTML = allHtml + categoryHtml;

  const allCheckbox = container.querySelector('[data-role="all"]');
  const categoryCheckboxes = Array.from(
    container.querySelectorAll('[data-role="category"]')
  );

  allCheckbox.addEventListener("change", () => {
    if (allCheckbox.checked) {
      categoryCheckboxes.forEach((cb) => {
        cb.checked = false;
        cb.disabled = true;
      });
    } else {
      categoryCheckboxes.forEach((cb) => (cb.disabled = false));
    }
    updateDeleteHint();
  });
  categoryCheckboxes.forEach((cb) =>
    cb.addEventListener("change", updateDeleteHint)
  );

  updateDeleteHint();
}

function getCheckedDeleteOptions() {
  const container = document.getElementById("delete-options");
  const checked = Array.from(
    container.querySelectorAll("input[type=checkbox]:checked")
  );
  const deleteAll = checked.some((cb) => cb.value === "__all__");
  const categoryKeys = deleteAll
    ? []
    : checked.filter((cb) => cb.dataset.role === "category").map((cb) => cb.value);
  return { deleteAll, categoryKeys };
}

function updateDeleteHint() {
  const hint = document.getElementById("delete-hint");
  const { deleteAll, categoryKeys } = getCheckedDeleteOptions();
  if (deleteAll) {
    hint.textContent = `全 ${Object.values(accounts).length} 件を削除します`;
  } else if (categoryKeys.length > 0) {
    hint.textContent = `選択中: ${categoryKeys.join(", ")}`;
  } else {
    hint.textContent = "";
  }
}

async function onDeleteConfirm() {
  const { deleteAll, categoryKeys } = getCheckedDeleteOptions();
  if (!deleteAll && categoryKeys.length === 0) {
    alert("削除する項目を選択してください。");
    return;
  }

  const message = deleteAll
    ? `全 ${Object.values(accounts).length} 件のデータを削除します。よろしいですか？`
    : `選択したカテゴリ (${categoryKeys.join(
        ", "
      )}) のデータを削除します。他に該当カテゴリを持たないアカウントは一覧から削除されます。よろしいですか？`;
  if (!confirm(message)) return;

  if (deleteAll) {
    accounts = {};
  } else {
    Object.keys(accounts).forEach((uid) => {
      const acc = accounts[uid];
      categoryKeys.forEach((key) => delete acc[key]);
      const hasAnyCategory = Object.keys(acc).some(
        (k) => !META_KEYS.has(k) && acc[k] === true
      );
      if (!hasAnyCategory) delete accounts[uid];
    });
  }

  await chrome.storage.local.set({ [STORAGE_KEY]: accounts });
  computeDynamicColumns();
  syncColumnOrder();
  populateFilterOptions();
  renderDeleteOptions();
  render();
  document.getElementById("delete-panel").hidden = true;
}

function renderStats() {
  const all = Object.values(accounts);
  const stats = document.getElementById("stats");
  stats.textContent = `総数: ${all.length} / フォロー中: ${
    all.filter((a) => a.following).length
  } / フォロワー: ${all.filter((a) => a.followers).length} / 相互: ${
    all.filter((a) => a.following && a.followers).length
  }`;
}

function render() {
  renderColgroup();
  renderHead();
  renderBody();
  renderStats();
}

function onExport() {
  const dataStr = JSON.stringify(Object.values(accounts), null, 2);
  const blob = new Blob([dataStr], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const ts = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  a.href = url;
  a.download = `x-accounts-${ts}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function mergeImportedAccounts(list) {
  list.forEach((item) => {
    const uid = item?.uid;
    if (!uid) return;
    const existing = accounts[uid] || {};
    const merged = { ...existing, ...item, uid };
    Object.keys(existing).forEach((k) => {
      if (typeof existing[k] === "boolean") {
        merged[k] = existing[k] || !!item[k];
      }
    });
    accounts[uid] = merged;
  });
}

async function onImport(e) {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    const list = Array.isArray(data) ? data : Object.values(data);
    mergeImportedAccounts(list);
    await chrome.storage.local.set({ [STORAGE_KEY]: accounts });
    computeDynamicColumns();
    syncColumnOrder();
    populateFilterOptions();
    renderDeleteOptions();
    render();
    alert(`${list.length}件のデータをインポートしました。`);
  } catch (err) {
    alert(`インポートに失敗しました: ${err.message}`);
  } finally {
    e.target.value = "";
  }
}

document.getElementById("search").addEventListener("input", renderBody);
document.getElementById("filter").addEventListener("change", renderBody);
document.getElementById("export-btn").addEventListener("click", onExport);
document.getElementById("import-btn").addEventListener("click", () => {
  document.getElementById("import-file").click();
});
document.getElementById("import-file").addEventListener("change", onImport);
document.getElementById("reload-btn").addEventListener("click", loadAccounts);
document.getElementById("delete-btn").addEventListener("click", () => {
  const panel = document.getElementById("delete-panel");
  panel.hidden = !panel.hidden;
  if (!panel.hidden) renderDeleteOptions();
});
document.getElementById("delete-cancel-btn").addEventListener("click", () => {
  document.getElementById("delete-panel").hidden = true;
});
document.getElementById("delete-confirm-btn").addEventListener("click", onDeleteConfirm);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[STORAGE_KEY]) {
    accounts = changes[STORAGE_KEY].newValue || {};
    computeDynamicColumns();
    syncColumnOrder();
    populateFilterOptions();
    renderDeleteOptions();
    render();
  }
});

loadAccounts();
