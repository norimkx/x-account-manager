(() => {
  "use strict";

  const STORAGE_KEY = "accounts";
  const COLLECTION_ENABLED_KEY = "collectionEnabled";

  let accountsCache = {};
  const dirtyUids = new Set();
  let pendingWrite = false;
  let writeTimer = null;
  let sessionNewCount = 0;
  let currentContext = null; // { key: string, label: string }
  let autoScrollTimer = null;
  let mutationObserver = null;
  let extractTimer = null;
  let lastHref = location.href;
  let collectionEnabled = true;

  // ---------- storage ----------
  function loadAccounts() {
    return chrome.storage.local.get([STORAGE_KEY, COLLECTION_ENABLED_KEY]).then((res) => {
      accountsCache = res[STORAGE_KEY] || {};
      collectionEnabled = res[COLLECTION_ENABLED_KEY] !== false; // 未設定時はデフォルト有効
    });
  }

  function scheduleSave() {
    pendingWrite = true;
    if (writeTimer) return;
    writeTimer = setTimeout(flushSave, 1000);
  }

  function flushSave() {
    writeTimer = null;
    if (!pendingWrite) return;
    pendingWrite = false;
    chrome.storage.local.set({ [STORAGE_KEY]: accountsCache }).then(() => {
      dirtyUids.clear();
      updatePanelStats();
    });
  }

  // リストのメンバーは「リストに追加されているユーザー」ポップアップ
  // (aria-labelledby="modal-header") の中だけに存在する。この要素を経由しない
  // と、リストページ本体のツイートタイムライン（リポスト等の投稿者リンクを含む）
  // を誤ってメンバーとして拾ってしまう。
  const MODAL_SELECTOR = 'div[aria-labelledby="modal-header"]';

  // ---------- context detection ----------
  // URL のパスだけで判定できる「種別」。DOM を触らないので抽出の直前にも
  // 安価に再確認でき、フォロー中/フォロワーのタブ切替直後の競合状態を防げる。
  function getPathContextType() {
    const path = location.pathname;
    if (/^\/[^/]+\/following\/?$/.test(path)) return "following";
    if (/^\/[^/]+\/(followers|verified_followers)\/?$/.test(path)) return "followers";
    if (/^\/i\/lists\/\d+/.test(path)) return "list";
    return null;
  }

  function detectContext() {
    const type = getPathContextType();
    if (type === "following") {
      return { key: "following", label: "フォロー中", requiresModal: false, type };
    }
    if (type === "followers") {
      return { key: "followers", label: "フォロワー", requiresModal: false, type };
    }
    if (type === "list") {
      const name = getListName();
      return { key: name, label: `リスト: ${name}`, requiresModal: true, type };
    }
    return null;
  }

  // 絵文字が <img alt="😀"> として描画されるケースに対応し、textContent では
  // 拾えない絵文字のみの名前も alt 属性から復元してテキスト化する
  function extractText(el) {
    if (!el) return "";
    let result = "";
    el.childNodes.forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        result += node.data;
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.tagName === "IMG") {
          result += node.getAttribute("alt") || "";
        } else {
          result += extractText(node);
        }
      }
    });
    return result;
  }

  function getListName() {
    const candidates = [
      'div[data-testid="primaryColumn"] h2[role="heading"]',
      'div[data-testid="primaryColumn"] h1[role="heading"]',
      'div[data-testid="primaryColumn"] div[role="heading"]',
    ];
    for (const sel of candidates) {
      const text = extractText(document.querySelector(sel)).trim();
      if (text) return text;
    }
    const title = document.title?.split(" / ")[0]?.trim();
    if (title) return title;
    const match = location.pathname.match(/\/i\/lists\/(\d+)/);
    return match ? `list_${match[1]}` : "list_unknown";
  }

  // X のパス予約語（プロフィールリンクの href と誤認しないよう除外する）
  const RESERVED_PATHS = new Set([
    "home", "explore", "notifications", "messages", "i", "settings",
    "search", "compose", "bookmarks", "lists", "topics", "communities",
    "jobs", "download", "tos", "privacy",
  ]);

  function extractProfileLinks(scope) {
    const links = Array.from(scope.querySelectorAll('a[role="link"][href^="/"]'));
    return links.filter((link) => {
      const href = link.getAttribute("href") || "";
      const m = href.match(/^\/(\w{1,15})$/);
      return !!m && !RESERVED_PATHS.has(m[1].toLowerCase());
    });
  }

  // account extraction: data-testid ベースの安定した属性のみに依存する
  // （script.js が使っていたハッシュ化 CSS クラス名は X の再デプロイで変化するため使用しない）
  function getAccountInfo(element) {
    const scope = element.querySelector('[data-testid="UserCell"]') || element;
    const links = extractProfileLinks(scope);
    if (links.length === 0) return { uid: undefined, username: undefined, iconUrl: undefined };

    const uid = `@${links[0].getAttribute("href").slice(1)}`;
    let username = "";
    for (const link of links) {
      // アバター画像へのリンクは装飾目的で aria-hidden="true" が付与されており、
      // 正方形アイコン採用アカウントではその <img alt="正方形のプロフィール画像">
      // が名前として誤抽出されてしまうため除外する
      if (link.getAttribute("aria-hidden") === "true") continue;
      const text = extractText(link).trim();
      if (text) {
        username = text;
        break;
      }
    }
    // アイコン画像: プロフィール画像 CDN のパスパターンで特定する（data-testid の
    // ハッシュ部分はユーザー名依存で毎回変わるため使わない）
    const avatarImg = scope.querySelector('img[src*="/profile_images/"]');
    const iconUrl = avatarImg?.getAttribute("src") || "";
    return { uid, username, iconUrl };
  }

  function updateResults(uid, username, iconUrl, contextKey) {
    if (!uid || !contextKey) return;
    const existing = accountsCache[uid];
    const alreadyFlagged = !!existing?.[contextKey];
    const iconChanged = iconUrl && existing?.icon !== iconUrl;
    const usernameChanged = username && existing?.username !== username;
    if (alreadyFlagged && !iconChanged && !usernameChanged) return;

    accountsCache[uid] = {
      ...existing,
      uid,
      username: username || existing?.username || "",
      icon: iconUrl || existing?.icon || "",
      [contextKey]: true,
      updatedAt: Date.now(),
    };
    dirtyUids.add(uid);
    if (!alreadyFlagged) sessionNewCount += 1;
    scheduleSave();
  }

  function getListModal() {
    return document.querySelector(MODAL_SELECTOR);
  }

  function extractMembers() {
    if (!currentContext || !collectionEnabled) return;

    // フォロー中⇔フォロワーのタブ切替直後は、URL 変化の検知（間欠ポーリング）
    // が追いつく前に古い currentContext のまま DOM 変化イベントが飛んでくること
    // があり、フォロー中をフォロワーとして誤って記録する等の原因になる。
    // 抽出の直前に実際の URL と照合し、ズレていれば再検出してから中断する。
    if (getPathContextType() !== currentContext.type) {
      refreshContext();
      return;
    }

    let elements;
    if (currentContext.requiresModal) {
      // リストは「リストに追加されているユーザー」ポップアップの中だけを対象にする。
      // ポップアップが開いていなければ何も取得しない（ページ本体のツイート
      // タイムラインを誤って拾わないようにするため）。
      const modal = getListModal();
      elements = modal
        ? modal.querySelectorAll('[data-testid="cellInnerDiv"]')
        : [];
    } else {
      // following/followers はページ本体が仮想スクロールリストで、
      // primaryColumn の直接の子孫として cellInnerDiv を辿れないことがあるため
      // スコープを絞らずドキュメント全体から探す（サイドバーの「おすすめユーザー」
      // 等は cellInnerDiv でラップされないため混入しない）。
      elements = document.querySelectorAll('[data-testid="cellInnerDiv"]');
    }

    let captured = 0;
    elements.forEach((el) => {
      const { uid, username, iconUrl } = getAccountInfo(el);
      if (uid) captured += 1;
      updateResults(uid, username, iconUrl, currentContext.key);
    });
    console.debug(
      `[XAM] extractMembers: cells=${elements.length}, captured=${captured}, context=${currentContext.key}`
    );
    updatePanelStats();
  }

  function scheduleExtract() {
    if (extractTimer) return;
    extractTimer = setTimeout(() => {
      extractTimer = null;
      extractMembers();
    }, 300);
  }

  window.addEventListener("wheel", scheduleExtract, { passive: true });

  // モーダルのダイアログ要素自体がスクロールするとは限らないため、実際に
  // overflow していて scrollHeight > clientHeight な祖先要素を実行時に探す。
  // ハッシュ化クラス名に依存しないための対策。
  function findScrollableAncestor(el) {
    let node = el?.parentElement;
    while (node && node !== document.body) {
      const style = window.getComputedStyle(node);
      if (
        (style.overflowY === "auto" || style.overflowY === "scroll") &&
        node.scrollHeight > node.clientHeight
      ) {
        return node;
      }
      node = node.parentElement;
    }
    return null;
  }

  function getListScrollTarget() {
    const modal = getListModal();
    if (!modal) return null;
    const cell = modal.querySelector('[data-testid="cellInnerDiv"]');
    return findScrollableAncestor(cell || modal) || modal;
  }

  // ---------- auto scroll ----------
  function startAutoScroll() {
    if (autoScrollTimer || !currentContext || !collectionEnabled) return;
    autoScrollTimer = setInterval(() => {
      // リストのポップアップはウィンドウではなく内部のスクロール領域が対象
      if (currentContext.requiresModal) {
        const target = getListScrollTarget();
        if (target) target.scrollTop += 800;
      } else {
        window.scrollBy(0, 800);
      }
      scheduleExtract();
    }, 400);
    updatePanelButtons();
  }

  function stopAutoScroll() {
    if (!autoScrollTimer) return;
    clearInterval(autoScrollTimer);
    autoScrollTimer = null;
    updatePanelButtons();
  }

  function toggleAutoScroll() {
    if (autoScrollTimer) stopAutoScroll();
    else startAutoScroll();
  }

  // ---------- SPA navigation detection ----------
  function checkNavigation() {
    if (location.href !== lastHref) {
      lastHref = location.href;
      stopAutoScroll();
      sessionNewCount = 0;
      refreshContext();
    }
  }

  // X は History API (pushState/replaceState) で画面遷移するため、ここをフック
  // して即座に検知する。間欠ポーリングだけだと最大待ち時間の間、フォロー中⇔
  // フォロワー切替直後に古いコンテキストのまま DOM 変化を拾ってしまう
  // （フォロー中をフォロワーと誤計上する等）レースコンディションの原因になる。
  ["pushState", "replaceState"].forEach((fn) => {
    const original = history[fn];
    history[fn] = function (...args) {
      const result = original.apply(this, args);
      checkNavigation();
      return result;
    };
  });
  window.addEventListener("popstate", checkNavigation);

  // フック漏れ（ごく稀な非標準の遷移など）に備えた保険のポーリング
  setInterval(checkNavigation, 1500);

  function refreshContext() {
    if (extractTimer) {
      clearTimeout(extractTimer);
      extractTimer = null;
    }
    currentContext = detectContext();
    if (mutationObserver) {
      mutationObserver.disconnect();
      mutationObserver = null;
    }
    if (currentContext) {
      mutationObserver = new MutationObserver(scheduleExtract);
      mutationObserver.observe(document.body, { childList: true, subtree: true });
      scheduleExtract();
    }
    updatePanel();
  }

  // ---------- UI panel (Shadow DOM) ----------
  let panelHost = null;
  let els = {};

  const PANEL_CSS = `
    .xam-panel { width: 220px; background: rgba(21,32,43,0.96); color:#e7e9ea;
      border-radius:12px; box-shadow:0 4px 24px rgba(0,0,0,0.35);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Hiragino Sans", "Noto Sans JP", sans-serif;
      overflow:hidden; }
    .xam-header { display:flex; justify-content:space-between; align-items:center;
      padding:10px 12px; background:rgba(255,255,255,0.06); }
    .xam-title { font-size:13px; font-weight:600; }
    .xam-close { background:none; border:none; color:#8b98a5; font-size:16px;
      line-height:1; cursor:pointer; padding:0 4px; }
    .xam-close:hover { color:#e7e9ea; }
    .xam-body { padding:10px 12px; display:flex; flex-direction:column; gap:6px; }
    .xam-row { display:flex; justify-content:space-between; font-size:12px; color:#8b98a5; }
    .xam-status { color:#e7e9ea; font-weight:500; max-width:130px; text-align:right;
      overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .xam-btn { margin-top:4px; padding:8px 10px; border-radius:8px;
      border:1px solid rgba(255,255,255,0.15); background:rgba(255,255,255,0.06);
      color:#e7e9ea; font-size:12px; cursor:pointer; width:100%; }
    .xam-btn:hover { background:rgba(255,255,255,0.12); }
    .xam-btn:disabled { opacity:0.5; cursor:not-allowed; }
    .xam-scroll-btn.xam-active { background:#1d9bf0; border-color:#1d9bf0; }
  `;

  function createPanel() {
    panelHost = document.createElement("div");
    panelHost.id = "xam-panel-host";
    Object.assign(panelHost.style, {
      position: "fixed",
      bottom: "16px",
      right: "16px",
      zIndex: 999999,
    });
    document.documentElement.appendChild(panelHost);
    const shadow = panelHost.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = PANEL_CSS;
    shadow.appendChild(style);

    const root = document.createElement("div");
    root.className = "xam-panel";
    root.innerHTML = `
      <div class="xam-header">
        <span class="xam-title">Xアカウント収集</span>
        <button class="xam-close" title="閉じる">×</button>
      </div>
      <div class="xam-body">
        <div class="xam-row"><span>状態</span><span class="xam-status">-</span></div>
        <div class="xam-row"><span>今回取得</span><span class="xam-session">0</span></div>
        <div class="xam-row"><span>累計保存</span><span class="xam-total">0</span></div>
        <button class="xam-btn xam-scroll-btn">自動スクロール開始</button>
        <button class="xam-btn xam-viewer-btn">ビューアーを開く</button>
      </div>
    `;
    shadow.appendChild(root);

    els = {
      status: root.querySelector(".xam-status"),
      session: root.querySelector(".xam-session"),
      total: root.querySelector(".xam-total"),
      scrollBtn: root.querySelector(".xam-scroll-btn"),
      viewerBtn: root.querySelector(".xam-viewer-btn"),
      closeBtn: root.querySelector(".xam-close"),
    };

    els.scrollBtn.addEventListener("click", toggleAutoScroll);
    els.viewerBtn.addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "OPEN_VIEWER" });
    });
    els.closeBtn.addEventListener("click", () => {
      panelHost.style.display = "none";
    });
  }

  function updatePanel() {
    if (!panelHost) createPanel();
    panelHost.style.display = currentContext ? "" : "none";
    if (!currentContext) {
      stopAutoScroll();
      return;
    }
    updatePanelStats();
    updatePanelButtons();
  }

  function updatePanelStats() {
    if (!els.session || !currentContext) return;
    els.session.textContent = String(sessionNewCount);
    els.total.textContent = String(Object.keys(accountsCache).length);
    if (!collectionEnabled) {
      els.status.textContent = "収集は無効です（拡張機能メニューで有効化）";
    } else if (currentContext.requiresModal) {
      const open = !!getListModal();
      els.status.textContent = open
        ? currentContext.label
        : `${currentContext.label}（メンバー一覧のポップアップを開いてください）`;
    } else {
      els.status.textContent = currentContext.label;
    }
  }

  function updatePanelButtons() {
    if (!els.scrollBtn) return;
    if (!collectionEnabled) {
      els.scrollBtn.textContent = "収集が無効です";
      els.scrollBtn.disabled = true;
      els.scrollBtn.classList.remove("xam-active");
      return;
    }
    els.scrollBtn.disabled = false;
    els.scrollBtn.textContent = autoScrollTimer ? "自動スクロール停止" : "自動スクロール開始";
    els.scrollBtn.classList.toggle("xam-active", !!autoScrollTimer);
  }

  // ---------- cross-tab sync ----------
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[STORAGE_KEY]) {
      const incoming = changes[STORAGE_KEY].newValue || {};
      const merged = { ...incoming };
      dirtyUids.forEach((uid) => {
        if (accountsCache[uid]) merged[uid] = accountsCache[uid];
      });
      accountsCache = merged;
      updatePanelStats();
    }
    if (changes[COLLECTION_ENABLED_KEY]) {
      collectionEnabled = changes[COLLECTION_ENABLED_KEY].newValue !== false;
      if (!collectionEnabled) stopAutoScroll();
      updatePanel();
    }
  });

  // ---------- init ----------
  loadAccounts().then(() => {
    refreshContext();
  });
})();
