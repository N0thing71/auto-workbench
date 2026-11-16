const MAX_LOG_LINES = 1200;

function parseLogEntry(raw) {
  const line = String(raw || "");
  // 匹配 OAS 标准格式: 2026-11-12 20:45:17.427 | ... | INFO | message
  const std = line.match(/^(\d{4}-\d{2}-\d{2}\s+)?(\d{2}:\d{2}:\d{2})(?:\.\d+)?\s*[│|]\s*(?:[^│|]+[│|]\s*)?(INFO|WARNING|WARN|ERROR|CRITICAL|DEBUG)\s*[│|]\s*(.*)$/i);
  if (std) {
    return {
      ts: std[2],
      level: std[3].toUpperCase() === "WARN" ? "WARNING" : std[3].toUpperCase(),
      msg: std[4],
      raw: line,
    };
  }
  const simple = line.match(/^(INFO|WARNING|WARN|ERROR|CRITICAL|DEBUG)[:\s]+(.*)$/i);
  if (simple) {
    return {
      ts: "",
      level: simple[1].toUpperCase() === "WARN" ? "WARNING" : simple[1].toUpperCase(),
      msg: simple[2],
      raw: line,
    };
  }
  let level = "INFO";
  if (/\b(CRITICAL)\b/.test(line)) level = "CRITICAL";
  else if (/\b(ERROR)\b|Traceback/.test(line)) level = "ERROR";
  else if (/\b(WARNING|WARN)\b/.test(line)) level = "WARNING";
  else if (/\bDEBUG\b/.test(line)) level = "DEBUG";
  return { ts: "", level, msg: line, raw: line };
}

export function initLogPanel({ el, resizerEl, centerEl, getState, onSetMode, onSetWidth, onToast }) {
  el.innerHTML = `
    <div class="log-collapsed-strip" id="lpExpandStrip" title="点击展开日志面板">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <polyline points="15 18 9 12 15 6"/>
      </svg>
      <span>输出信息</span>
    </div>
    <div class="log-normal-view">
      <div class="log-header">
        <span class="log-title">输出信息</span>
        <div style="display:flex; gap:6px; align-items:center;">
          <button class="btn btn-sm" id="lpCollapseBtn" type="button" title="收缩日志面板">收缩</button>
          <button class="btn btn-sm btn-accent-outline" id="lpZoomBtn" type="button" title="放大/还原日志 (Esc 还原)">放大</button>
        </div>
      </div>
      <div class="log-status-card">
        <div class="log-status-row">
          <span style="color:var(--text-sec);">当前状态：<b id="lpStateTxt" style="color:var(--text-main);">空闲</b></span>
          <span id="lpTaskTxt" style="color:var(--accent); font-size:12px;"></span>
        </div>
        <div class="log-status-row">
          <span style="color:var(--text-sec);">当前进度</span>
          <span id="lpProgressTxt" style="color:var(--text-main); font-weight:600;">等待启动</span>
        </div>
        <div class="progress-track" id="lpProgressTrack">
          <div class="progress-fill" id="lpProgressFill"></div>
        </div>
      </div>
      <div class="log-toolbar">
        <div class="log-filter-row">
          <div class="lvl-group" id="lpLevelGroup">
            <button class="lvl-btn active" type="button" data-lvl="ALL">全部</button>
            <button class="lvl-btn" type="button" data-lvl="INFO">INFO</button>
            <button class="lvl-btn" type="button" data-lvl="WARNING">WARN</button>
            <button class="lvl-btn" type="button" data-lvl="ERROR">ERROR</button>
          </div>
          <div style="display:flex; gap:6px; align-items:center;">
            <label style="display:inline-flex; align-items:center; gap:4px; font-size:11.5px; color:var(--text-sec); cursor:pointer;">
              <input type="checkbox" id="lpAutoScrollChk" checked style="accent-color:var(--accent); width:14px; height:14px;" />
              自动滚动
            </label>
            <button class="btn btn-sm" id="lpCopyBtn" type="button">复制</button>
            <button class="btn btn-sm" id="lpClearBtn" type="button">清空</button>
          </div>
        </div>
        <input type="text" id="lpSearchInp" placeholder="搜索日志关键词..." />
      </div>
      <div class="log-viewer" id="lpViewer"></div>
    </div>
  `;

  const viewer = el.querySelector("#lpViewer");
  const autoScrollChk = el.querySelector("#lpAutoScrollChk");
  const searchInp = el.querySelector("#lpSearchInp");

  let filterLevel = "ALL";
  let filterText = "";
  let entries = [];
  let stickToBottom = true;

  function isNearBottom() {
    return viewer.scrollHeight - viewer.scrollTop - viewer.clientHeight <= 28;
  }

  viewer.addEventListener("scroll", () => {
    stickToBottom = isNearBottom();
  });

  el.querySelector("#lpExpandStrip").addEventListener("click", () => {
    onSetMode("normal");
  });
  el.querySelector("#lpCollapseBtn").addEventListener("click", () => {
    onSetMode("collapsed");
  });
  el.querySelector("#lpZoomBtn").addEventListener("click", () => {
    const { uiState } = getState();
    onSetMode(uiState.logMode === "expanded" ? "normal" : "expanded");
  });
  el.querySelectorAll("#lpLevelGroup .lvl-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      filterLevel = btn.dataset.lvl;
      el.querySelectorAll("#lpLevelGroup .lvl-btn").forEach((x) => x.classList.toggle("active", x === btn));
      renderLogs();
    });
  });
  searchInp.addEventListener("input", () => {
    filterText = searchInp.value.trim().toLowerCase();
    renderLogs();
  });
  autoScrollChk.addEventListener("change", () => {
    if (autoScrollChk.checked) {
      stickToBottom = true;
      viewer.scrollTop = viewer.scrollHeight;
    }
  });
  el.querySelector("#lpClearBtn").addEventListener("click", () => {
    entries = [];
    renderLogs();
    onToast("已清空屏幕日志（不影响后台日志文件）");
  });
  el.querySelector("#lpCopyBtn").addEventListener("click", async () => {
    const visible = filteredEntries().map((x) => x.raw).join("\n");
    if (!visible) return onToast("当前没有可复制的日志");
    try {
      await navigator.clipboard.writeText(visible);
      onToast("已复制当前日志到剪贴板");
    } catch (_) {
      onToast("复制失败，请手动选中复制");
    }
  });

  // 拖拽调整右侧日志宽度
  let dragging = false;
  resizerEl.addEventListener("mousedown", (e) => {
    const { uiState } = getState();
    if (uiState.logMode !== "normal") return;
    dragging = true;
    resizerEl.classList.add("dragging");
    document.body.style.userSelect = "none";
    e.preventDefault();
  });
  window.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    const totalW = window.innerWidth;
    const maxW = Math.floor(totalW * 0.65);
    const nextW = Math.max(280, Math.min(maxW, totalW - e.clientX));
    onSetWidth(nextW);
  });
  window.addEventListener("mouseup", () => {
    if (!dragging) return;
    dragging = false;
    resizerEl.classList.remove("dragging");
    document.body.style.userSelect = "";
  });

  function filteredEntries() {
    return entries.filter((item) => {
      if (filterLevel === "INFO" && item.level !== "INFO") return false;
      if (filterLevel === "WARNING" && item.level !== "WARNING") return false;
      if (filterLevel === "ERROR" && item.level !== "ERROR" && item.level !== "CRITICAL") return false;
      if (filterText && !item.raw.toLowerCase().includes(filterText)) return false;
      return true;
    });
  }

  function makeLineEl(item) {
    const div = document.createElement("div");
    const lvlCls =
      item.level === "CRITICAL"
        ? "crit"
        : item.level === "ERROR"
          ? "err"
          : item.level === "WARNING"
            ? "warn"
            : item.level === "DEBUG"
              ? "debug"
              : "info";
    div.className = `log-line ${lvlCls}`;
    if (item.ts) {
      const tsSpan = document.createElement("span");
      tsSpan.className = "ts";
      tsSpan.textContent = item.ts;
      const lvlSpan = document.createElement("span");
      lvlSpan.className = "lvl";
      lvlSpan.textContent = item.level;
      const msgSpan = document.createElement("span");
      msgSpan.textContent = item.msg;
      div.append(tsSpan, lvlSpan, msgSpan);
    } else {
      div.textContent = item.raw;
    }
    return div;
  }

  function renderLogs() {
    const wasAtBottom = stickToBottom && autoScrollChk.checked;
    const list = filteredEntries();
    const frag = document.createDocumentFragment();
    list.forEach((item) => frag.appendChild(makeLineEl(item)));
    viewer.replaceChildren(frag);
    if (wasAtBottom) {
      viewer.scrollTop = viewer.scrollHeight;
    }
  }

  function appendLines(lines) {
    if (!Array.isArray(lines) || !lines.length) return;
    const shouldScroll = stickToBottom && autoScrollChk.checked;
    let added = false;
    for (const raw of lines) {
      if (!raw) continue;
      const parsed = parseLogEntry(raw);
      entries.push(parsed);
      if (entries.length > MAX_LOG_LINES) entries.shift();
      added = true;
    }
    if (added) {
      renderLogs();
      if (shouldScroll) viewer.scrollTop = viewer.scrollHeight;
    }
  }

  function resetLogs(lines = []) {
    entries = [];
    appendLines(lines);
  }

  function renderStatus() {
    const { uiState, bizState } = getState();
    el.classList.remove("collapsed", "expanded");
    centerEl.style.display = "";
    resizerEl.style.display = "";

    const zoomBtn = el.querySelector("#lpZoomBtn");
    if (uiState.logMode === "collapsed") {
      el.classList.add("collapsed");
      resizerEl.style.display = "none";
      zoomBtn.textContent = "放大";
    } else if (uiState.logMode === "expanded") {
      el.classList.add("expanded");
      centerEl.style.display = "none";
      resizerEl.style.display = "none";
      zoomBtn.textContent = "还原";
    } else {
      el.style.width = `${uiState.logWidth}px`;
      zoomBtn.textContent = "放大";
    }

    const stTxt = el.querySelector("#lpStateTxt");
    if (uiState.isStopping) {
      stTxt.textContent = "停止中";
      stTxt.style.color = "var(--warn)";
    } else if (bizState.scriptState === 1) {
      stTxt.textContent = "运行中";
      stTxt.style.color = "var(--success)";
    } else if (bizState.scriptState === 2) {
      stTxt.textContent = "异常/告警";
      stTxt.style.color = "var(--error)";
    } else {
      stTxt.textContent = "空闲";
      stTxt.style.color = "var(--text-main)";
    }

    el.querySelector("#lpTaskTxt").textContent = bizState.runningTaskName || "";

    const pTxt = el.querySelector("#lpProgressTxt");
    const pTrack = el.querySelector("#lpProgressTrack");
    const pFill = el.querySelector("#lpProgressFill");
    if (bizState.progressCur !== null && bizState.progressMax > 0) {
      const pct = Math.min(100, Math.round((bizState.progressCur / bizState.progressMax) * 100));
      pTxt.textContent = `${bizState.progressCur} / ${bizState.progressMax} (${pct}%)`;
      pTrack.classList.add("active");
      pFill.style.width = `${pct}%`;
    } else {
      pTxt.textContent = bizState.progressStage || (bizState.scriptState === 1 ? "运行中..." : "等待启动");
      pTrack.classList.remove("active");
    }
  }

  return { renderStatus, appendLines, resetLogs };
}
