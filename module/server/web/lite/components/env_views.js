import { buildAccordionGroup, createParamRow } from "./task_workspace.js";

export function initEnvViews({
  homeEl,
  desktopEl,
  globalEl,
  getState,
  onNavigate,
  onSelectTask,
  onToggleTaskEnable,
  onScanWindows,
  onSaveArg,
  onResetDefault,
  onWarn,
}) {
  let homeShowAll = false;

  function renderHome() {
    const { uiState, bizState, t } = getState();
    const enabledCount = bizState.scheduleSummary.filter((s) => s.enable).length;
    const totalSched = bizState.scheduleSummary.length;

    let statusText = "空闲";
    if (uiState.isStopping) statusText = "停止中";
    else if (bizState.scriptState === 1) statusText = "运行中";
    else if (bizState.scriptState === 2) statusText = "异常";

    const modeText = uiState.runMode === "single" ? "单任务即刻模式" : "完整定时调度";
    const connText = bizState.desktopEnable
      ? bizState.desktopPid
        ? `桌面端 · PID ${bizState.desktopPid}`
        : "桌面端 · 自动识别窗口"
      : `模拟器 · ${bizState.deviceSerial || "默认设备"}`;

    const taskLookup = new Map();
    bizState.categories.forEach((c) => c.tasks.forEach((item) => taskLookup.set(item.id, item)));

    homeEl.replaceChildren();

    // 顶部概览头
    const head = document.createElement("div");
    head.className = "ws-head";
    head.innerHTML = `
      <div class="ws-title-block">
        <div class="ws-title-row">
          <h2 class="ws-title">工作台概览</h2>
          <span class="info-pill">${bizState.activeConfig || "-"}</span>
        </div>
        <div class="ws-sub">快速查看运行环境、切换常用任务或管理定时调度队列</div>
      </div>
      <div class="ws-actions">
        <button type="button" class="btn btn-accent-outline" id="homeScanBtn">检测游戏窗口 PID</button>
        <button type="button" class="btn" id="homeGoTasksBtn">进入任务中心</button>
      </div>
    `;
    head.querySelector("#homeScanBtn").addEventListener("click", onScanWindows);
    head.querySelector("#homeGoTasksBtn").addEventListener("click", () => onNavigate("tasks"));
    homeEl.appendChild(head);

    // 4张状态卡
    const cards = document.createElement("div");
    cards.className = "overview-grid";
    cards.innerHTML = `
      <div class="stat-card">
        <span class="stat-label">运行状态</span>
        <span class="stat-value">${statusText}</span>
        <span style="font-size:12px; color:var(--text-sec);">当前执行：${bizState.runningTaskName || "无"}</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">启动模式</span>
        <span class="stat-value">${modeText}</span>
        <span style="font-size:12px; color:var(--text-sec);">选定任务：${t(uiState.selectedTask) || uiState.selectedTask}</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">控制目标</span>
        <span class="stat-value">${connText}</span>
        <span style="font-size:12px; color:var(--text-sec);">支持桌面端双开 PID 隔离绑定</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">定时队列状态</span>
        <span class="stat-value">已启用 ${enabledCount} / ${totalSched}</span>
        <span style="font-size:12px; color:var(--text-sec);">可在下方开关随时启停调度项</span>
      </div>
    `;
    homeEl.appendChild(cards);

    // 常用任务快捷入口
    const pinHead = document.createElement("div");
    pinHead.className = "groups-toolbar";
    pinHead.innerHTML = `
      <span class="groups-toolbar-title">常用任务快捷入口（点击直接配置或启动）</span>
      <button type="button" class="btn btn-sm" id="homeAllTasksBtn">管理全部任务</button>
    `;
    pinHead.querySelector("#homeAllTasksBtn").addEventListener("click", () => onNavigate("tasks"));
    homeEl.appendChild(pinHead);

    const quickGrid = document.createElement("div");
    quickGrid.className = "task-grid";
    const pinnedItems = uiState.pinnedTasks.map((id) => taskLookup.get(id)).filter(Boolean);
    if (!pinnedItems.length) {
      quickGrid.innerHTML = `<div style="color:var(--text-muted); grid-column:1/-1;">暂无收藏任务，请前往任务中心添加星标收藏。</div>`;
    } else {
      pinnedItems.forEach((item) => {
        const card = document.createElement("div");
        card.className = "task-card" + (item.id === uiState.selectedTask ? " active" : "");
        card.innerHTML = `<span class="task-card-name"></span><span style="color:var(--accent); font-size:12px;">配置 →</span>`;
        card.querySelector(".task-card-name").textContent = item.label;
        card.addEventListener("click", () => {
          onSelectTask(item.id);
          onNavigate("tasks");
        });
        quickGrid.appendChild(card);
      });
    }
    homeEl.appendChild(quickGrid);

    // 调度队列概览表
    const schedHead = document.createElement("div");
    schedHead.className = "groups-toolbar";
    schedHead.innerHTML = `
      <span class="groups-toolbar-title">定时调度概览</span>
      <div style="display:flex; gap:6px;">
        <button type="button" class="btn btn-sm ${!homeShowAll ? "btn-accent-outline" : ""}" id="homeOnlyEnabled">仅看已启用 (${enabledCount})</button>
        <button type="button" class="btn btn-sm ${homeShowAll ? "btn-accent-outline" : ""}" id="homeAllSched">全部任务 (${totalSched})</button>
      </div>
    `;
    schedHead.querySelector("#homeOnlyEnabled").addEventListener("click", () => {
      homeShowAll = false;
      renderHome();
    });
    schedHead.querySelector("#homeAllSched").addEventListener("click", () => {
      homeShowAll = true;
      renderHome();
    });
    homeEl.appendChild(schedHead);

    const rows = homeShowAll
      ? bizState.scheduleSummary
      : bizState.scheduleSummary.filter((item) => item.enable);

    if (!rows.length) {
      const empty = document.createElement("div");
      empty.className = "stat-card";
      empty.style.color = "var(--text-sec)";
      empty.textContent = homeShowAll
        ? "当前配置暂无可调度任务。"
        : "当前尚未启用任何定时任务；如需单刷请直接用底部「单任务模式」，或点击上方「全部任务」开启对应任务调度。";
      homeEl.appendChild(empty);
    } else {
      const table = document.createElement("table");
      table.className = "data-table";
      table.innerHTML = `
        <thead>
          <tr>
            <th>任务名称</th>
            <th style="width:90px;">启用调度</th>
            <th style="width:170px;">下次运行时间</th>
            <th style="width:76px;">优先级</th>
            <th style="width:88px;">操作</th>
          </tr>
        </thead>
        <tbody></tbody>
      `;
      const tbody = table.querySelector("tbody");
      rows.forEach((item) => {
        const tr = document.createElement("tr");
        const tdName = document.createElement("td");
        tdName.textContent = item.label || item.id;

        const tdEnable = document.createElement("td");
        const label = document.createElement("label");
        label.className = "toggle-switch";
        const chk = document.createElement("input");
        chk.type = "checkbox";
        chk.checked = Boolean(item.enable);
        chk.addEventListener("change", () => {
          onToggleTaskEnable(item.id, chk.checked);
        });
        const track = document.createElement("span");
        track.className = "toggle-track";
        track.innerHTML = `<span class="toggle-thumb"></span>`;
        label.append(chk, track);
        tdEnable.appendChild(label);

        const tdNext = document.createElement("td");
        tdNext.style.color = "var(--text-sec)";
        tdNext.textContent = item.next_run || "-";

        const tdPri = document.createElement("td");
        tdPri.style.color = "var(--text-sec)";
        tdPri.textContent = String(item.priority ?? 5);

        const tdAct = document.createElement("td");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-sm";
        btn.textContent = "去配置";
        btn.addEventListener("click", () => {
          onSelectTask(item.id);
          onNavigate("tasks");
        });
        tdAct.appendChild(btn);

        tr.append(tdName, tdEnable, tdNext, tdPri, tdAct);
        tbody.appendChild(tr);
      });
      homeEl.appendChild(table);
    }
  }

  function renderModuleAccordions({ container, taskId, defaultOpenKeys, openGroupsMap, onToggleGroup }) {
    const { bizState, t } = getState();
    const argsMap = bizState.taskArgsCache[taskId];
    if (!argsMap) {
      const loading = document.createElement("div");
      loading.style.cssText = "color:var(--text-sec); padding:16px 4px;";
      loading.textContent = `正在加载 ${taskId} 配置...`;
      container.appendChild(loading);
      return;
    }

    if (!openGroupsMap[taskId]) {
      openGroupsMap[taskId] = new Set(defaultOpenKeys);
    }
    const openSet = openGroupsMap[taskId];

    const list = document.createElement("div");
    list.className = "groups-list";

    Object.keys(argsMap).forEach((groupKey) => {
      const args = Array.isArray(argsMap[groupKey]) ? argsMap[groupKey] : [];
      if (!args.length) return;
      const rows = args.map((arg) =>
        createParamRow({ taskId, groupName: groupKey, arg, t, onSave: onSaveArg, onWarn })
      );
      const groupTitle = t(groupKey) || groupKey;
      const acc = buildAccordionGroup({
        key: groupKey,
        title: groupTitle,
        count: rows.length,
        open: openSet.has(groupKey),
        onToggle: (gKey, nextOpen) => {
          if (nextOpen) openSet.add(gKey);
          else openSet.delete(gKey);
          if (onToggleGroup) onToggleGroup();
        },
        children: rows,
      });
      list.appendChild(acc);
    });

    container.appendChild(list);
  }

  function renderDesktop() {
    const { uiState, bizState } = getState();
    desktopEl.replaceChildren();

    const badgeCls =
      uiState.saveStatus === "saving"
        ? "saving"
        : uiState.saveStatus === "error"
          ? "error"
          : "saved";
    const badgeTxt =
      uiState.saveStatus === "saving"
        ? "保存中..."
        : uiState.saveStatus === "error"
          ? "保存失败"
          : "已保存";

    const head = document.createElement("div");
    head.className = "ws-head";
    head.innerHTML = `
      <div class="ws-title-block">
        <div class="ws-title-row">
          <h2 class="ws-title">桌面端与连接控制</h2>
          <span class="save-badge ${badgeCls}">${badgeTxt}</span>
        </div>
        <div class="ws-sub">配置桌面端窗口绑定（含多开 PID 绑定）、模拟器设备与性能参数</div>
      </div>
      <div class="ws-actions">
        <button type="button" class="btn btn-accent-outline" id="dtScanBtn">扫描并绑定游戏窗口 PID</button>
        <button type="button" class="btn btn-sm" id="dtResetBtn">恢复 Script 默认</button>
      </div>
    `;
    head.querySelector("#dtScanBtn").addEventListener("click", onScanWindows);
    head.querySelector("#dtResetBtn").addEventListener("click", () => onResetDefault("Script"));
    desktopEl.appendChild(head);

    const statusBar = document.createElement("div");
    statusBar.className = "overview-grid";
    statusBar.innerHTML = `
      <div class="stat-card">
        <span class="stat-label">桌面端开关</span>
        <span class="stat-value">${bizState.desktopEnable ? "已开启" : "未开启"}</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">当前绑定 PID</span>
        <span class="stat-value">${bizState.desktopPid || "未指定（按标题识别）"}</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">模拟器序列号</span>
        <span class="stat-value">${bizState.deviceSerial || "-"}</span>
      </div>
    `;
    desktopEl.appendChild(statusBar);

    renderModuleAccordions({
      container: desktopEl,
      taskId: "Script",
      defaultOpenKeys: ["desktop", "device"],
      openGroupsMap: uiState.openGroups,
    });
  }

  function renderGlobal() {
    const { uiState } = getState();
    globalEl.replaceChildren();

    const badgeCls =
      uiState.saveStatus === "saving"
        ? "saving"
        : uiState.saveStatus === "error"
          ? "error"
          : "saved";
    const badgeTxt =
      uiState.saveStatus === "saving"
        ? "保存中..."
        : uiState.saveStatus === "error"
          ? "保存失败"
          : "已保存";

    const head = document.createElement("div");
    head.className = "ws-head";
    head.innerHTML = `
      <div class="ws-title-block">
        <div class="ws-title-row">
          <h2 class="ws-title">全局设置</h2>
          <span class="save-badge ${badgeCls}">${badgeTxt}</span>
        </div>
        <div class="ws-sub">配置皮肤识别、账号全局配置（GlobalGame）与重启登录策略（Restart）</div>
      </div>
      <div class="ws-actions">
        <button type="button" class="btn btn-sm" id="glResetGameBtn">恢复 GlobalGame 默认</button>
        <button type="button" class="btn btn-sm" id="glResetRestartBtn">恢复 Restart 默认</button>
      </div>
    `;
    head.querySelector("#glResetGameBtn").addEventListener("click", () => onResetDefault("GlobalGame"));
    head.querySelector("#glResetRestartBtn").addEventListener("click", () => onResetDefault("Restart"));
    globalEl.appendChild(head);

    const gTitle = document.createElement("div");
    gTitle.className = "groups-toolbar-title";
    gTitle.textContent = "全局游戏配置（GlobalGame）";
    globalEl.appendChild(gTitle);

    renderModuleAccordions({
      container: globalEl,
      taskId: "GlobalGame",
      defaultOpenKeys: ["costume_config", "team"],
      openGroupsMap: uiState.openGroups,
    });

    const rTitle = document.createElement("div");
    rTitle.className = "groups-toolbar-title";
    rTitle.style.marginTop = "6px";
    rTitle.textContent = "重启与登录策略（Restart）";
    globalEl.appendChild(rTitle);

    renderModuleAccordions({
      container: globalEl,
      taskId: "Restart",
      defaultOpenKeys: ["scheduler", "task_config"],
      openGroupsMap: uiState.openGroups,
    });
  }

  return { renderHome, renderDesktop, renderGlobal };
}
