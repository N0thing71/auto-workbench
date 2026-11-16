import { initHeader } from "./components/header.js";
import { initSidebar } from "./components/sidebar.js";
import { initTaskWorkspace } from "./components/task_workspace.js";
import { initEnvViews } from "./components/env_views.js";
import { initLogPanel } from "./components/log_panel.js";
import { initBottomBar } from "./components/bottom_bar.js";

const PINNED_STORAGE_KEY = "oas_lite_pinned_v1";
const LOG_WIDTH_STORAGE_KEY = "oas_lite_log_w_v1";
const RUN_MODE_STORAGE_KEY = "oas_lite_run_mode_v1";
const ACTIVE_TASK_STORAGE_KEY = "oas_lite_task_v1";

function loadJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

function saveStorage(key, value) {
  try {
    localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
  } catch (_) {
    // ignore storage quota errors
  }
}

const uiState = {
  navView: "tasks", // 'home' | 'tasks' | 'desktop' | 'global'
  sidebarExpanded: false,
  activeCat: "__quick__",
  selectedTask: loadJsonStorage(ACTIVE_TASK_STORAGE_KEY, "Orochi") || "Orochi",
  pinnedTasks: loadJsonStorage(PINNED_STORAGE_KEY, null) || [],
  searchQuery: "",
  openGroups: {}, // { [taskId]: Set<groupKey> }
  preSearchOpenGroups: {}, // { [taskId]: Set<groupKey> }
  saveStatus: "saved", // 'saved' | 'saving' | 'error'
  logMode: "normal", // 'normal' | 'collapsed' | 'expanded'
  logWidth: Number(localStorage.getItem(LOG_WIDTH_STORAGE_KEY)) || 420,
  runMode: localStorage.getItem(RUN_MODE_STORAGE_KEY) || "single",
  execPending: false,
  isStopping: false,
};

const bizState = {
  configs: [],
  activeConfig: "",
  categories: [],
  quickTasks: [],
  translations: {},
  scheduleSummary: [],
  taskArgsCache: {}, // { [taskId]: Record<groupKey, ArgItem[]> }
  scriptState: 0, // 0 INACTIVE, 1 RUNNING, 2 WARNING, 3 UPDATING
  runningTaskName: "",
  desktopEnable: false,
  desktopPid: "",
  deviceSerial: "",
  progressCur: null,
  progressMax: 0,
  progressStage: "",
};

function t(key) {
  return bizState.translations[key] || "";
}

function getState() {
  return { uiState, bizState, t };
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, options);
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body && body.detail) detail = body.detail;
    } catch (_) {}
    throw new Error(detail);
  }
  return res.json();
}

// ---------- UI 组件实例化 ----------
const headerComp = initHeader({
  el: document.getElementById("appHeader"),
  getState,
  onSelectAccount: async (cfgName) => {
    if (!cfgName || cfgName === bizState.activeConfig) return;
    bizState.taskArgsCache = {};
    await loadBootstrap(cfgName);
  },
  onOpenGlobal: () => navigateTo("global"),
});

const sidebarComp = initSidebar({
  el: document.getElementById("sidebar"),
  getState,
  onNavigate: (view) => navigateTo(view),
  onToggleExpand: () => {
    uiState.sidebarExpanded = !uiState.sidebarExpanded;
    sidebarComp.render();
  },
  onRefresh: async () => {
    bizState.taskArgsCache = {};
    await loadBootstrap(bizState.activeConfig);
    showToast("已重新加载当前账号配置");
  },
});

const logComp = initLogPanel({
  el: document.getElementById("logPane"),
  resizerEl: document.getElementById("resizer"),
  centerEl: document.getElementById("centerPane"),
  getState,
  onSetMode: (mode) => {
    uiState.logMode = mode;
    logComp.renderStatus();
  },
  onSetWidth: (w) => {
    uiState.logWidth = w;
    saveStorage(LOG_WIDTH_STORAGE_KEY, String(w));
    logComp.renderStatus();
  },
  onToast: showToast,
});

const bottomComp = initBottomBar({
  el: document.getElementById("bottomBar"),
  getState,
  onChangeMode: (mode) => {
    uiState.runMode = mode;
    saveStorage(RUN_MODE_STORAGE_KEY, mode);
    headerComp.render();
    bottomComp.render();
    if (uiState.navView === "home") envComp.renderHome();
  },
  onStart: startTask,
  onStop: stopTask,
});

const taskComp = initTaskWorkspace({
  el: document.getElementById("view-tasks"),
  getState,
  onSelectCategory: (catId) => {
    uiState.activeCat = catId;
    taskComp.renderHeaderAndNav();
  },
  onSelectTask: async (taskId) => {
    await selectTask(taskId);
  },
  onTogglePin: (taskId) => {
    const idx = uiState.pinnedTasks.indexOf(taskId);
    if (idx >= 0) {
      uiState.pinnedTasks.splice(idx, 1);
      showToast(`已从常用移除：${t(taskId) || taskId}`);
    } else {
      uiState.pinnedTasks.push(taskId);
      showToast(`已添加到常用：${t(taskId) || taskId}`);
    }
    saveStorage(PINNED_STORAGE_KEY, uiState.pinnedTasks);
    taskComp.renderHeaderAndNav();
    if (uiState.navView === "home") envComp.renderHome();
  },
  onSearchChange: (q) => {
    const prevEmpty = !uiState.searchQuery.trim();
    const nextEmpty = !q.trim();
    const taskId = uiState.selectedTask;

    if (prevEmpty && !nextEmpty && uiState.openGroups[taskId]) {
      uiState.preSearchOpenGroups[taskId] = new Set(uiState.openGroups[taskId]);
    }
    uiState.searchQuery = q;
    if (!prevEmpty && nextEmpty && uiState.preSearchOpenGroups[taskId]) {
      uiState.openGroups[taskId] = new Set(uiState.preSearchOpenGroups[taskId]);
      delete uiState.preSearchOpenGroups[taskId];
    }
    taskComp.renderHeaderAndNav();
    taskComp.renderParams();
  },
  onSetGroupOpen: (taskId, groupKey, open) => {
    if (!uiState.openGroups[taskId]) uiState.openGroups[taskId] = new Set();
    if (open) uiState.openGroups[taskId].add(groupKey);
    else uiState.openGroups[taskId].delete(groupKey);
  },
  onSetAllGroupsOpen: (taskId, keys, open) => {
    uiState.openGroups[taskId] = open ? new Set(keys) : new Set();
    taskComp.renderParams();
  },
  onResetDefault: (taskId) => openResetConfirmModal(taskId),
  onSaveArg: saveArg,
  onWarn: (msg) => showToast(msg),
});

const envComp = initEnvViews({
  homeEl: document.getElementById("view-home"),
  desktopEl: document.getElementById("view-desktop"),
  globalEl: document.getElementById("view-global"),
  getState,
  onNavigate: (view) => navigateTo(view),
  onSelectTask: async (taskId) => {
    await selectTask(taskId);
  },
  onToggleTaskEnable: async (taskId, enable) => {
    await saveArg(taskId, "scheduler", "enable", "boolean", enable ? "true" : "false");
  },
  onScanWindows: openWindowScanner,
  onSaveArg: saveArg,
  onResetDefault: (taskId) => openResetConfirmModal(taskId),
  onWarn: (msg) => showToast(msg),
});

// ---------- 核心逻辑与状态同步 ----------
async function loadTaskArgs(taskId, force = false) {
  if (!bizState.activeConfig || !taskId) return null;
  if (!force && bizState.taskArgsCache[taskId]) {
    return bizState.taskArgsCache[taskId];
  }
  const data = await fetchJson(
    `/${encodeURIComponent(bizState.activeConfig)}/${encodeURIComponent(taskId)}/args`
  );
  bizState.taskArgsCache[taskId] = data;
  return data;
}

async function selectTask(taskId) {
  uiState.selectedTask = taskId;
  saveStorage(ACTIVE_TASK_STORAGE_KEY, taskId);
  uiState.searchQuery = "";
  taskComp.renderHeaderAndNav();
  taskComp.renderParams();
  try {
    await loadTaskArgs(taskId);
    taskComp.renderParams();
  } catch (err) {
    showToast(`加载任务参数失败: ${err.message}`);
  }
}

async function navigateTo(view) {
  uiState.navView = view;
  if (uiState.logMode === "expanded") {
    uiState.logMode = "normal";
    logComp.renderStatus();
  }
  sidebarComp.render();

  document.querySelectorAll(".view-section").forEach((sec) => {
    sec.classList.toggle("active", sec.id === `view-${view}`);
  });

  if (view === "home") {
    envComp.renderHome();
  } else if (view === "tasks") {
    taskComp.renderAll();
    if (!bizState.taskArgsCache[uiState.selectedTask]) {
      await loadTaskArgs(uiState.selectedTask);
      taskComp.renderParams();
    }
  } else if (view === "desktop") {
    envComp.renderDesktop();
    if (!bizState.taskArgsCache["Script"]) {
      await loadTaskArgs("Script");
      envComp.renderDesktop();
    }
  } else if (view === "global") {
    envComp.renderGlobal();
    await Promise.all([
      bizState.taskArgsCache["GlobalGame"] ? Promise.resolve() : loadTaskArgs("GlobalGame"),
      bizState.taskArgsCache["Restart"] ? Promise.resolve() : loadTaskArgs("Restart"),
    ]);
    envComp.renderGlobal();
  }
}

async function saveArg(taskId, groupName, argName, types, value) {
  if (!bizState.activeConfig) return;
  uiState.saveStatus = "saving";
  updateSaveBadges();
  try {
    const url =
      `/${encodeURIComponent(bizState.activeConfig)}/${encodeURIComponent(taskId)}/` +
      `${encodeURIComponent(groupName)}/${encodeURIComponent(argName)}/value` +
      `?types=${encodeURIComponent(types)}&value=${encodeURIComponent(value)}`;
    const ok = await fetchJson(url, { method: "PUT" });
    if (ok === false) {
      throw new Error("参数校验未通过");
    }

    // 同步本地缓存值
    const cached = bizState.taskArgsCache[taskId];
    let parsedVal = value;
    if (types === "boolean") parsedVal = value === "true" || value === true;
    else if (types === "integer") parsedVal = parseInt(value, 10);
    else if (types === "number") parsedVal = parseFloat(value);

    if (cached && Array.isArray(cached[groupName])) {
      const targetArg = cached[groupName].find((x) => x.name === argName);
      if (targetArg) targetArg.value = parsedVal;
    }

    if (taskId === "Script") {
      if (groupName === "desktop" && argName === "enable") bizState.desktopEnable = Boolean(parsedVal);
      if (groupName === "desktop" && argName === "pid") bizState.desktopPid = String(parsedVal || "");
      if (groupName === "device" && argName === "serial") bizState.deviceSerial = String(parsedVal || "");
      headerComp.render();
      if (uiState.navView === "desktop") envComp.renderDesktop();
    }

    if (groupName === "scheduler" && argName === "enable") {
      const sch = bizState.scheduleSummary.find((x) => x.id === taskId);
      if (sch) sch.enable = Boolean(parsedVal);
      if (uiState.navView === "home") envComp.renderHome();
    }

    uiState.saveStatus = "saved";
    updateSaveBadges();
  } catch (err) {
    uiState.saveStatus = "error";
    updateSaveBadges();
    showToast(`保存失败: ${err.message}`);
  }
}

function updateSaveBadges() {
  if (uiState.navView === "tasks") {
    taskComp.renderHeaderAndNav();
  } else if (uiState.navView === "desktop") {
    envComp.renderDesktop();
  } else if (uiState.navView === "global") {
    envComp.renderGlobal();
  }
}

// ---------- 恢复默认二次确认 ----------
let pendingResetTask = "";
const confirmModal = document.getElementById("confirmModal");
const confirmMsg = document.getElementById("confirmMsg");

function openResetConfirmModal(taskId) {
  pendingResetTask = taskId;
  const label = t(taskId) || taskId;
  confirmMsg.textContent = `确认将配置账号「${bizState.activeConfig}」下的「${label} (${taskId})」全部参数恢复为默认值吗？此操作将立即写入配置文件。`;
  confirmModal.classList.add("open");
}

document.getElementById("confirmCancelBtn").addEventListener("click", () => {
  confirmModal.classList.remove("open");
  pendingResetTask = "";
});
document.getElementById("confirmOkBtn").addEventListener("click", async () => {
  const target = pendingResetTask;
  confirmModal.classList.remove("open");
  pendingResetTask = "";
  if (!target || !bizState.activeConfig) return;
  try {
    await fetchJson(
      `/lite/api/${encodeURIComponent(bizState.activeConfig)}/${encodeURIComponent(target)}/reset_default`,
      { method: "POST" }
    );
    delete bizState.taskArgsCache[target];
    await loadTaskArgs(target, true);
    if (target === "Script") {
      await loadBootstrap(bizState.activeConfig, true);
    } else {
      if (uiState.navView === "tasks" && uiState.selectedTask === target) taskComp.renderAll();
      if (uiState.navView === "global") envComp.renderGlobal();
    }
    showToast(`已将「${t(target) || target}」恢复为默认配置`);
  } catch (err) {
    showToast(`恢复默认失败: ${err.message}`);
  }
});

// ---------- 桌面端游戏窗口 PID 扫描模态框 ----------
const winModal = document.getElementById("winModal");
const winListEl = document.getElementById("winList");

document.getElementById("winCloseBtn").addEventListener("click", () => {
  winModal.classList.remove("open");
});

async function openWindowScanner() {
  winListEl.innerHTML = `<div style="color:var(--text-sec); padding:10px 4px;">正在扫描当前桌面窗口与阴阳师客户端进程...</div>`;
  winModal.classList.add("open");
  try {
    const data = await fetchJson("/lite/api/desktop_windows");
    const list = Array.isArray(data.windows) ? data.windows : [];
    if (!list.length) {
      winListEl.innerHTML = `<div style="color:var(--text-muted); padding:12px 4px;">未检测到正在运行的桌面窗口或 onmyoji.exe 进程，请先启动阴阳师客户端后重试。</div>`;
      return;
    }
    winListEl.replaceChildren();
    list.forEach((w) => {
      const row = document.createElement("div");
      row.className = "win-row" + (w.is_recommended ? " rec" : "");
      const info = document.createElement("div");
      info.innerHTML = `
        <div style="font-weight:600; color:var(--text-main);">
          ${w.is_recommended ? `<span style="color:var(--accent); margin-right:6px;">[推荐]</span>` : ""}
          <span></span>
        </div>
        <div style="font-size:12px; color:var(--text-sec); margin-top:2px;">
          PID: ${w.pid} · 进程: ${w.exe} · 客户区尺寸: ${w.width}×${w.height}
        </div>
      `;
      info.querySelector("div > span:last-child").textContent = w.title;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-sm btn-accent-outline";
      btn.textContent = "绑定此 PID";
      btn.addEventListener("click", async () => {
        try {
          await fetchJson(`/lite/api/${encodeURIComponent(bizState.activeConfig)}/bind_pid`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ pid: w.pid }),
          });
          bizState.desktopEnable = true;
          bizState.desktopPid = String(w.pid);
          delete bizState.taskArgsCache["Script"];
          winModal.classList.remove("open");
          headerComp.render();
          if (uiState.navView === "home") envComp.renderHome();
          if (uiState.navView === "desktop") {
            await loadTaskArgs("Script", true);
            envComp.renderDesktop();
          }
          showToast(`已绑定桌面端 PID: ${w.pid}`);
        } catch (err) {
          showToast(`绑定失败: ${err.message}`);
        }
      });

      row.append(info, btn);
      winListEl.appendChild(row);
    });
  } catch (err) {
    winListEl.innerHTML = `<div style="color:var(--error); padding:10px 4px;">扫描失败：${err.message}</div>`;
  }
}

// ---------- 任务启动与停止 ----------
async function startTask() {
  if (!bizState.activeConfig || uiState.execPending || uiState.isStopping) return;
  uiState.execPending = true;
  bottomComp.render();
  try {
    bizState.progressCur = null;
    bizState.progressMax = 0;
    bizState.progressStage = "正在启动脚本...";
    logComp.renderStatus();

    const payload =
      uiState.runMode === "single"
        ? { mode: "single", task: uiState.selectedTask }
        : { mode: "scheduler", task: null };
    await fetchJson(`/lite/api/${encodeURIComponent(bizState.activeConfig)}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    bizState.scriptState = 1;
    if (uiState.runMode === "single") {
      bizState.runningTaskName = t(uiState.selectedTask) || uiState.selectedTask;
    }
    showToast(
      uiState.runMode === "single"
        ? `已启动单任务：${t(uiState.selectedTask) || uiState.selectedTask}`
        : "已启动完整定时调度"
    );
  } catch (err) {
    showToast(`启动失败: ${err.message}`);
  } finally {
    uiState.execPending = false;
    headerComp.render();
    bottomComp.render();
    logComp.renderStatus();
    if (uiState.navView === "home") envComp.renderHome();
  }
}

async function stopTask() {
  if (!bizState.activeConfig || uiState.execPending) return;
  uiState.execPending = true;
  uiState.isStopping = true;
  headerComp.render();
  bottomComp.render();
  logComp.renderStatus();
  try {
    await fetchJson(`/lite/api/${encodeURIComponent(bizState.activeConfig)}/stop`, {
      method: "POST",
    });
    bizState.scriptState = 0;
    bizState.runningTaskName = "";
    bizState.progressCur = null;
    bizState.progressMax = 0;
    bizState.progressStage = "已手动停止";
    showToast("脚本已停止");
  } catch (err) {
    showToast(`停止失败: ${err.message}`);
  } finally {
    uiState.execPending = false;
    uiState.isStopping = false;
    headerComp.render();
    bottomComp.render();
    logComp.renderStatus();
    if (uiState.navView === "home") envComp.renderHome();
  }
}

// ---------- WebSocket 实时日志与状态 ----------
let ws = null;
let wsConfig = "";
let wsReconnectTimer = null;

function parseRealProgressFromLine(line) {
  const s = String(line || "");
  const taskMatch = s.match(/Current task:\s*([A-Za-z0-9_]+)/i);
  if (taskMatch) {
    const taskKey = taskMatch[1];
    bizState.runningTaskName = t(taskKey) || taskKey;
  }
  const countSlash = s.match(/(?:Battle count|Progress|Current count)\s*[:：]\s*(\d+)\s*\/\s*(\d+)/i);
  if (countSlash) {
    bizState.progressCur = parseInt(countSlash[1], 10);
    bizState.progressMax = parseInt(countSlash[2], 10);
  }
  const uiMatch = s.match(/<<<\s*UI GOTO\s+([A-Za-z0-9_]+)\s*>>>/i);
  if (uiMatch) {
    bizState.progressStage = `页面切换: ${uiMatch[1]}`;
  } else if (/Battle win|战斗胜利/i.test(s)) {
    bizState.progressStage = "战斗胜利";
  } else if (/Auto battle|自动战斗/i.test(s)) {
    bizState.progressStage = "自动战斗中";
  }
}

function connectWebSocket(cfgName) {
  clearTimeout(wsReconnectTimer);
  if (ws) {
    try {
      ws._manualClose = true;
      ws.close();
    } catch (_) {}
    ws = null;
  }
  if (!cfgName) return;
  wsConfig = cfgName;
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const url = `${proto}//${location.host}/ws/${encodeURIComponent(cfgName)}`;
  const socket = new WebSocket(url);
  ws = socket;

  socket.onmessage = (ev) => {
    const raw = ev.data;
    if (typeof raw !== "string") return;
    const trimmed = raw.trim();
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      try {
        const msg = JSON.parse(trimmed);
        if (typeof msg.state === "number") {
          bizState.scriptState = msg.state;
          uiState.isStopping = false;
          if (msg.state === 0) {
            bizState.runningTaskName = "";
            if (bizState.progressStage === "正在启动脚本...") {
              bizState.progressStage = "已结束";
            }
          }
          headerComp.render();
          bottomComp.render();
          logComp.renderStatus();
          if (uiState.navView === "home") envComp.renderHome();
        }
        if (msg.single_task) {
          bizState.runningTaskName = t(msg.single_task) || msg.single_task;
          logComp.renderStatus();
        }
        if (msg.schedule && msg.schedule.running && msg.schedule.running.name) {
          const rn = msg.schedule.running.name;
          bizState.runningTaskName = t(rn) || rn;
          logComp.renderStatus();
        }
        return;
      } catch (_) {}
    }

    const lines = raw.split(/\r?\n/).filter(Boolean);
    lines.forEach(parseRealProgressFromLine);
    logComp.appendLines(lines);
    logComp.renderStatus();
  };

  socket.onclose = () => {
    if (socket._manualClose || wsConfig !== cfgName) return;
    wsReconnectTimer = setTimeout(() => {
      if (bizState.activeConfig === cfgName) connectWebSocket(cfgName);
    }, 2500);
  };
}

// ---------- Bootstrap ----------
async function loadBootstrap(configName = "", keepLogs = false) {
  try {
    const q = configName ? `?config_name=${encodeURIComponent(configName)}` : "";
    const data = await fetchJson(`/lite/api/bootstrap${q}`);

    bizState.configs = data.configs || [];
    bizState.activeConfig = data.active_config || "";
    bizState.categories = data.categories || [];
    bizState.quickTasks = data.quick_tasks || [];
    bizState.translations = data.translations || {};
    bizState.scriptState = typeof data.state === "number" ? data.state : 0;
    bizState.runningTaskName =
      bizState.scriptState === 1 && data.running_task
        ? t(data.running_task) || data.running_task
        : "";
    bizState.desktopEnable = Boolean(data.desktop_enable);
    bizState.desktopPid = data.desktop_pid || "";
    bizState.deviceSerial = data.device_serial || "";
    bizState.scheduleSummary = data.schedule_summary || [];

    if (bizState.scriptState === 0) {
      bizState.progressCur = null;
      bizState.progressMax = 0;
      bizState.progressStage = "";
    }

    if (!uiState.pinnedTasks.length && bizState.quickTasks.length) {
      uiState.pinnedTasks = [...bizState.quickTasks];
      saveStorage(PINNED_STORAGE_KEY, uiState.pinnedTasks);
    }

    // 确保 selectedTask 有效
    const allTaskIds = new Set();
    bizState.categories.forEach((c) => {
      if (c.id !== "Script") c.tasks.forEach((item) => allTaskIds.add(item.id));
    });
    if (!allTaskIds.has(uiState.selectedTask)) {
      uiState.selectedTask = allTaskIds.has("Orochi") ? "Orochi" : [...allTaskIds][0] || "Orochi";
    }

    if (!keepLogs) {
      const logs = Array.isArray(data.recent_logs) ? data.recent_logs : [];
      if (bizState.scriptState === 1) {
        logs.forEach(parseRealProgressFromLine);
      }
      logComp.resetLogs(logs);
      connectWebSocket(bizState.activeConfig);
    }

    headerComp.render();
    sidebarComp.render();
    bottomComp.render();
    logComp.renderStatus();

    await navigateTo(uiState.navView);
  } catch (err) {
    showToast(`初始化失败: ${err.message}`);
  }
}

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (confirmModal.classList.contains("open")) {
      confirmModal.classList.remove("open");
      return;
    }
    if (winModal.classList.contains("open")) {
      winModal.classList.remove("open");
      return;
    }
    if (uiState.logMode === "expanded") {
      uiState.logMode = "normal";
      logComp.renderStatus();
    }
  }
});

loadBootstrap();
