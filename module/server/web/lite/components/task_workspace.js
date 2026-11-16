function convertToUnderscore(name) {
  return String(name || "")
    .replace(/([A-Z])/g, (m, p1, offset) => (offset > 0 ? "_" : "") + p1.toLowerCase())
    .replace(/^_/, "");
}

const GROUP_PRIORITY = [
  "primary",
  "team",
  "battle",
  "other",
  "scheduler",
];

function classifyGroup(taskId, groupName) {
  const snakeTask = convertToUnderscore(taskId);
  if (
    groupName === snakeTask ||
    groupName === `${snakeTask}_config` ||
    groupName.endsWith("_config") &&
      groupName !== "general_battle_config" &&
      groupName !== "invite_config" &&
      groupName !== "costume_config"
  ) {
    return "primary";
  }
  if (groupName === "invite_config" || groupName === "switch_soul") {
    return "team";
  }
  if (groupName === "general_battle" || groupName === "general_battle_config") {
    return "battle";
  }
  if (groupName === "scheduler") {
    return "scheduler";
  }
  return "other";
}

function getGroupDisplayTitle(taskId, groupName, t) {
  const baseTitle = t(groupName) || groupName;
  const kind = classifyGroup(taskId, groupName);
  if (kind === "primary") {
    return `${baseTitle}（基础参数）`;
  }
  if (kind === "scheduler") {
    return `${baseTitle}（定时调度设置）`;
  }
  if (groupName === "general_battle" || groupName === "general_battle_config") {
    return `${baseTitle}（战斗与执行设置）`;
  }
  if (groupName === "invite_config" || groupName === "switch_soul") {
    return `${baseTitle}（队伍与御魂设置）`;
  }
  return baseTitle;
}

function sortGroupKeys(taskId, keys) {
  return [...keys].sort((a, b) => {
    const ka = GROUP_PRIORITY.indexOf(classifyGroup(taskId, a));
    const kb = GROUP_PRIORITY.indexOf(classifyGroup(taskId, b));
    if (ka !== kb) return ka - kb;
    return 0;
  });
}

function validateTypedValue(type, raw) {
  const s = String(raw ?? "").trim();
  if (type === "integer") {
    if (!/^-?\d+$/.test(s)) return { ok: false, msg: "请输入整数" };
    return { ok: true, value: String(parseInt(s, 10)) };
  }
  if (type === "number") {
    const n = Number(s);
    if (!s || Number.isNaN(n)) return { ok: false, msg: "请输入有效数字" };
    return { ok: true, value: String(n) };
  }
  if (type === "time") {
    if (!/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(s)) {
      return { ok: false, msg: "时间格式须为 HH:MM:SS（例如 07:00:00）" };
    }
    return { ok: true, value: s };
  }
  if (type === "time_delta") {
    if (!/^0\d\s([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(s)) {
      return { ok: false, msg: "间隔格式须为 DD HH:MM:SS，天数 00~09（例如 01 00:00:00）" };
    }
    return { ok: true, value: s };
  }
  if (type === "date_time") {
    if (!/^\d{4}-\d{2}-\d{2}\s([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(s)) {
      return { ok: false, msg: "日期时间格式须为 YYYY-MM-DD HH:MM:SS" };
    }
    return { ok: true, value: s };
  }
  return { ok: true, value: String(raw ?? "") };
}

export function createParamRow({ taskId, groupName, arg, t, onSave, onWarn }) {
  const name = t(arg.name) || arg.title || arg.name;
  const helpKey = `${arg.name}_help`;
  const helpTrans = t(helpKey);
  let desc = helpTrans || "";
  if (!desc && arg.description && arg.description !== helpKey) {
    desc = t(arg.description) || arg.description;
  }

  const row = document.createElement("div");
  row.className = "param-row";
  row.dataset.paramKey = `${groupName}.${arg.name}`;
  row.dataset.argName = arg.name;
  row.dataset.groupName = groupName;
  row.dataset.label = name;
  row.dataset.searchText = `${name} ${arg.name} ${groupName} ${desc} ${String(arg.value ?? "")}`.toLowerCase();

  const info = document.createElement("div");
  info.className = "param-info";

  const nameEl = document.createElement("div");
  nameEl.className = "param-name";
  nameEl.textContent = name;
  info.appendChild(nameEl);

  if (desc) {
    const descEl = document.createElement("div");
    descEl.className = "param-desc";
    descEl.textContent = desc;
    info.appendChild(descEl);
  }

  const ctrl = document.createElement("div");
  ctrl.className = "param-control";

  const curVal = arg.value;
  const argType = arg.type || "string";

  if (argType === "boolean") {
    const label = document.createElement("label");
    label.className = "toggle-switch";

    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = Boolean(curVal);

    const track = document.createElement("span");
    track.className = "toggle-track";
    const thumb = document.createElement("span");
    thumb.className = "toggle-thumb";
    track.appendChild(thumb);

    const txt = document.createElement("span");
    txt.className = "toggle-text";
    txt.textContent = chk.checked ? "开启" : "关闭";

    chk.addEventListener("change", () => {
      txt.textContent = chk.checked ? "开启" : "关闭";
      onSave(taskId, groupName, arg.name, "boolean", chk.checked ? "true" : "false");
    });

    label.append(chk, track, txt);
    ctrl.appendChild(label);
  } else if (argType === "enum" && Array.isArray(arg.enumEnum)) {
    const opts = arg.enumEnum;
    if (opts.length <= 3) {
      const grp = document.createElement("div");
      grp.className = "radio-group";
      const radioName = `r_${taskId}_${groupName}_${arg.name}_${Math.random().toString(36).slice(2, 6)}`;
      opts.forEach((optVal) => {
        const optLabel = document.createElement("label");
        optLabel.className = "radio-opt";
        const inp = document.createElement("input");
        inp.type = "radio";
        inp.name = radioName;
        inp.value = String(optVal);
        inp.checked = String(curVal) === String(optVal);
        inp.addEventListener("change", () => {
          if (inp.checked) onSave(taskId, groupName, arg.name, "string", String(optVal));
        });
        const dot = document.createElement("span");
        dot.className = "radio-dot";
        const span = document.createElement("span");
        span.textContent = t(optVal) || String(optVal);
        optLabel.append(inp, dot, span);
        grp.appendChild(optLabel);
      });
      ctrl.appendChild(grp);
    } else if (opts.length <= 18) {
      const grp = document.createElement("div");
      grp.className = "pill-group";
      opts.forEach((optVal) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "pill-btn" + (String(curVal) === String(optVal) ? " active" : "");
        btn.textContent = t(optVal) || String(optVal);
        btn.addEventListener("click", () => {
          grp.querySelectorAll(".pill-btn").forEach((x) => x.classList.remove("active"));
          btn.classList.add("active");
          onSave(taskId, groupName, arg.name, "string", String(optVal));
        });
        grp.appendChild(btn);
      });
      ctrl.appendChild(grp);
    } else {
      const sel = document.createElement("select");
      opts.forEach((optVal) => {
        const o = document.createElement("option");
        o.value = String(optVal);
        o.textContent = t(optVal) || String(optVal);
        if (String(curVal) === String(optVal)) o.selected = true;
        sel.appendChild(o);
      });
      sel.addEventListener("change", () => {
        onSave(taskId, groupName, arg.name, "string", sel.value);
      });
      ctrl.appendChild(sel);
    }
  } else if (argType === "integer" || argType === "number") {
    const step = argType === "integer" ? 1 : 0.1;
    const box = document.createElement("div");
    box.className = "stepper";

    const minus = document.createElement("button");
    minus.type = "button";
    minus.textContent = "-";

    const inp = document.createElement("input");
    inp.type = "number";
    inp.step = String(step);
    inp.value = curVal ?? 0;
    let lastValid = String(curVal ?? 0);

    const plus = document.createElement("button");
    plus.type = "button";
    plus.textContent = "+";

    const commitNumber = (raw) => {
      const check = validateTypedValue(argType, raw);
      if (!check.ok) {
        inp.value = lastValid;
        if (onWarn) onWarn(check.msg);
        return;
      }
      lastValid = check.value;
      inp.value = check.value;
      onSave(taskId, groupName, arg.name, argType, check.value);
    };

    minus.addEventListener("click", () => {
      const cur = Number(inp.value || 0);
      const next = argType === "integer" ? Math.round(cur - 1) : Math.round((cur - 0.1) * 1000) / 1000;
      commitNumber(next);
    });
    plus.addEventListener("click", () => {
      const cur = Number(inp.value || 0);
      const next = argType === "integer" ? Math.round(cur + 1) : Math.round((cur + 0.1) * 1000) / 1000;
      commitNumber(next);
    });
    inp.addEventListener("change", () => {
      commitNumber(inp.value);
    });

    box.append(minus, inp, plus);
    ctrl.appendChild(box);
  } else if (argType === "multi_line") {
    const ta = document.createElement("textarea");
    ta.rows = 3;
    ta.value = curVal ?? "";
    ta.addEventListener("change", () => {
      onSave(taskId, groupName, arg.name, "string", ta.value);
    });
    ctrl.appendChild(ta);
  } else {
    const inp = document.createElement("input");
    inp.type = "text";
    inp.value = curVal ?? "";
    let lastValid = String(curVal ?? "");

    if (argType === "time") inp.placeholder = "HH:MM:SS（如 07:00:00）";
    else if (argType === "time_delta") inp.placeholder = "DD HH:MM:SS（如 01 00:00:00）";
    else if (argType === "date_time") inp.placeholder = "YYYY-MM-DD HH:MM:SS";

    inp.addEventListener("change", () => {
      const check = validateTypedValue(argType, inp.value);
      if (!check.ok) {
        inp.value = lastValid;
        if (onWarn) onWarn(check.msg);
        return;
      }
      lastValid = check.value;
      inp.value = check.value;
      onSave(taskId, groupName, arg.name, argType, check.value);
    });
    ctrl.appendChild(inp);
  }

  row.append(info, ctrl);
  return row;
}

export function buildAccordionGroup({ key, title, count, open, onToggle, children }) {
  const wrap = document.createElement("div");
  wrap.className = "acc-group" + (open ? " open" : "");
  wrap.dataset.groupKey = key;

  const header = document.createElement("button");
  header.type = "button";
  header.className = "acc-header";
  header.innerHTML = `
    <span class="acc-title-wrap">
      <svg class="acc-chevron" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4">
        <polyline points="9 18 15 12 9 6"></polyline>
      </svg>
      <span class="acc-title"></span>
      <span class="acc-count">${count} 项</span>
    </span>
  `;
  header.querySelector(".acc-title").textContent = title;
  header.addEventListener("click", () => {
    const nextOpen = !wrap.classList.contains("open");
    wrap.classList.toggle("open", nextOpen);
    if (onToggle) onToggle(key, nextOpen);
  });

  const body = document.createElement("div");
  body.className = "acc-body";
  const inner = document.createElement("div");
  inner.className = "acc-inner";
  const content = document.createElement("div");
  content.className = "acc-content";

  children.forEach((child) => content.appendChild(child));
  inner.appendChild(content);
  body.appendChild(inner);
  wrap.append(header, body);
  return wrap;
}

export function initTaskWorkspace({
  el,
  getState,
  onSelectCategory,
  onSelectTask,
  onTogglePin,
  onSearchChange,
  onSetGroupOpen,
  onSetAllGroupsOpen,
  onResetDefault,
  onSaveArg,
  onWarn,
}) {
  el.innerHTML = `
    <div class="ws-head">
      <div class="ws-title-block">
        <div class="ws-title-row">
          <h2 class="ws-title" id="twTaskTitle">加载中...</h2>
          <span class="info-pill" id="twCatBadge">常用</span>
          <span class="save-badge saved" id="twSaveBadge">已保存</span>
        </div>
        <div class="ws-sub">
          <span id="twTaskDesc">任务配置 · 修改后自动保存</span>
        </div>
      </div>
      <div class="ws-actions">
        <div class="search-box">
          <svg class="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
          </svg>
          <input type="text" id="twSearchInput" placeholder="搜索当前任务配置项..." />
          <button type="button" class="search-clear" id="twSearchClear" title="清空搜索">×</button>
        </div>
        <button type="button" class="btn btn-sm" id="twResetBtn">恢复默认</button>
      </div>
    </div>

    <div class="cat-strip" id="twCatStrip"></div>
    <div class="task-grid" id="twTaskGrid"></div>

    <div class="search-hits" id="twSearchHits" style="display:none;"></div>

    <div class="groups-toolbar">
      <span class="groups-toolbar-title" id="twGroupHeader">当前任务参数</span>
      <div style="display:flex; gap:6px;">
        <button type="button" class="btn btn-sm" id="twExpandAllBtn">全部展开</button>
        <button type="button" class="btn btn-sm" id="twCollapseAllBtn">全部收起</button>
      </div>
    </div>

    <div class="groups-list" id="twGroupsList"></div>
  `;

  const searchInp = el.querySelector("#twSearchInput");
  const searchClear = el.querySelector("#twSearchClear");

  searchInp.addEventListener("input", () => {
    onSearchChange(searchInp.value);
  });
  searchClear.addEventListener("click", () => {
    searchInp.value = "";
    onSearchChange("");
    searchInp.focus();
  });
  el.querySelector("#twResetBtn").addEventListener("click", () => {
    const { uiState } = getState();
    onResetDefault(uiState.selectedTask);
  });
  el.querySelector("#twExpandAllBtn").addEventListener("click", () => {
    const { uiState, bizState } = getState();
    const argsMap = bizState.taskArgsCache[uiState.selectedTask];
    if (!argsMap) return;
    onSetAllGroupsOpen(uiState.selectedTask, Object.keys(argsMap), true);
  });
  el.querySelector("#twCollapseAllBtn").addEventListener("click", () => {
    const { uiState, bizState } = getState();
    const argsMap = bizState.taskArgsCache[uiState.selectedTask];
    if (!argsMap) return;
    onSetAllGroupsOpen(uiState.selectedTask, Object.keys(argsMap), false);
  });

  function getTaskCategories(bizState) {
    // Script 类别归属「桌面端」与「全局设置」独立侧栏页面，任务中心保留全部 6 个任务分类 + 常用
    return bizState.categories.filter((c) => c.id !== "Script");
  }

  function resolveDefaultOpenKeys(taskId, sortedKeys) {
    const open = new Set();
    const firstPrimary = sortedKeys.find((k) => classifyGroup(taskId, k) === "primary");
    if (firstPrimary) {
      open.add(firstPrimary);
    } else if (sortedKeys.length > 0) {
      open.add(sortedKeys[0]);
    }
    return open;
  }

  function findTaskInfo(bizState, taskId) {
    for (const cat of bizState.categories) {
      const hit = cat.tasks.find((item) => item.id === taskId);
      if (hit) return { task: hit, cat };
    }
    return { task: { id: taskId, label: taskId }, cat: { id: "", label: "任务" } };
  }

  function renderHeaderAndNav() {
    const { uiState, bizState, t } = getState();
    const taskId = uiState.selectedTask;
    const { task, cat } = findTaskInfo(bizState, taskId);

    el.querySelector("#twTaskTitle").textContent = task.label || t(taskId) || taskId;
    el.querySelector("#twCatBadge").textContent = cat.label || "任务";

    const badge = el.querySelector("#twSaveBadge");
    badge.className = "save-badge";
    if (uiState.saveStatus === "saving") {
      badge.classList.add("saving");
      badge.textContent = "保存中...";
    } else if (uiState.saveStatus === "error") {
      badge.classList.add("error");
      badge.textContent = "保存失败";
    } else {
      badge.classList.add("saved");
      badge.textContent = "已保存";
    }

    if (searchInp.value !== uiState.searchQuery) {
      searchInp.value = uiState.searchQuery;
    }
    searchClear.classList.toggle("visible", Boolean(uiState.searchQuery));

    // 分类标签条
    const catStrip = el.querySelector("#twCatStrip");
    const taskCats = getTaskCategories(bizState);
    const allCats = [{ id: "__quick__", label: "★ 常用" }, ...taskCats];
    catStrip.replaceChildren();
    allCats.forEach((c) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cat-btn" + (uiState.activeCat === c.id ? " active" : "");
      btn.textContent = c.label;
      btn.addEventListener("click", () => onSelectCategory(c.id));
      catStrip.appendChild(btn);
    });

    // 任务卡片网格
    const grid = el.querySelector("#twTaskGrid");
    grid.replaceChildren();
    let list = [];
    if (uiState.activeCat === "__quick__") {
      const taskLookup = new Map();
      bizState.categories.forEach((c) => c.tasks.forEach((item) => taskLookup.set(item.id, item)));
      list = uiState.pinnedTasks
        .map((id) => taskLookup.get(id))
        .filter(Boolean);
    } else {
      const found = taskCats.find((c) => c.id === uiState.activeCat);
      list = found ? found.tasks : [];
    }

    if (!list.length) {
      const empty = document.createElement("div");
      empty.style.cssText = "color:var(--text-muted); font-size:12.5px; padding:8px 2px; grid-column:1/-1;";
      empty.textContent =
        uiState.activeCat === "__quick__"
          ? "暂无常用收藏任务，可前往任意分类点击任务右侧星标 ★ 添加收藏。"
          : "该分类下暂无任务。";
      grid.appendChild(empty);
    } else {
      const pinnedSet = new Set(uiState.pinnedTasks);
      list.forEach((item) => {
        const card = document.createElement("div");
        card.className = "task-card" + (item.id === taskId ? " active" : "");
        card.title = `${item.label} (${item.id})`;

        const nameSpan = document.createElement("span");
        nameSpan.className = "task-card-name";
        nameSpan.textContent = item.label;

        const star = document.createElement("button");
        star.type = "button";
        const isPinned = pinnedSet.has(item.id);
        star.className = "star-btn" + (isPinned ? " pinned" : "");
        star.textContent = isPinned ? "★" : "☆";
        star.title = isPinned ? "取消收藏" : "加入常用";
        star.addEventListener("click", (e) => {
          e.stopPropagation();
          onTogglePin(item.id);
        });

        card.addEventListener("click", () => onSelectTask(item.id));
        card.append(nameSpan, star);
        grid.appendChild(card);
      });
    }
  }

  function renderParams() {
    const { uiState, bizState, t } = getState();
    const taskId = uiState.selectedTask;
    const argsMap = bizState.taskArgsCache[taskId];
    const groupsList = el.querySelector("#twGroupsList");
    const hitsEl = el.querySelector("#twSearchHits");

    if (!argsMap) {
      hitsEl.style.display = "none";
      groupsList.innerHTML = `<div style="color:var(--text-sec); padding:16px 4px;">正在加载 ${taskId} 配置参数...</div>`;
      return;
    }

    const sortedKeys = sortGroupKeys(taskId, Object.keys(argsMap));
    if (!uiState.openGroups[taskId]) {
      uiState.openGroups[taskId] = resolveDefaultOpenKeys(taskId, sortedKeys);
    }
    const openSet = uiState.openGroups[taskId];
    const query = uiState.searchQuery.trim().toLowerCase();

    groupsList.replaceChildren();
    hitsEl.replaceChildren();

    const matchedRows = [];
    let renderedGroups = 0;

    sortedKeys.forEach((groupKey) => {
      const args = Array.isArray(argsMap[groupKey]) ? argsMap[groupKey] : [];
      if (!args.length) return;

      const rowNodes = [];
      args.forEach((arg) => {
        const row = createParamRow({
          taskId,
          groupName: groupKey,
          arg,
          t,
          onSave: onSaveArg,
          onWarn,
        });
        const isMatch = !query || row.dataset.searchText.includes(query);
        if (isMatch) {
          if (query) {
            row.classList.add("highlight");
            matchedRows.push({
              groupKey,
              groupTitle: getGroupDisplayTitle(taskId, groupKey, t),
              label: row.dataset.label,
              row,
            });
          }
          rowNodes.push(row);
        }
      });

      if (query && !rowNodes.length) {
        return;
      }

      const isOpen = query ? true : openSet.has(groupKey);
      const groupNode = buildAccordionGroup({
        key: groupKey,
        title: getGroupDisplayTitle(taskId, groupKey, t),
        count: rowNodes.length,
        open: isOpen,
        onToggle: (gKey, nextOpen) => {
          if (!query) onSetGroupOpen(taskId, gKey, nextOpen);
        },
        children: rowNodes,
      });
      groupsList.appendChild(groupNode);
      renderedGroups += 1;
    });

    if (query) {
      hitsEl.style.display = "flex";
      const summary = document.createElement("span");
      summary.style.cssText = "font-size:12px; color:var(--text-sec); align-self:center; margin-right:4px;";
      summary.textContent = matchedRows.length
        ? `共匹配 ${matchedRows.length} 项：`
        : `未找到包含“${uiState.searchQuery.trim()}”的配置项`;
      hitsEl.appendChild(summary);

      matchedRows.slice(0, 14).forEach((item) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "search-hit-chip";
        chip.textContent = item.label;
        chip.title = item.groupTitle;
        chip.addEventListener("click", () => {
          item.row.scrollIntoView({ behavior: "smooth", block: "center" });
        });
        hitsEl.appendChild(chip);
      });
    } else {
      hitsEl.style.display = "none";
    }

    if (!renderedGroups && query) {
      const empty = document.createElement("div");
      empty.style.cssText = "color:var(--text-muted); padding:18px 8px; text-align:center;";
      empty.textContent = "没有匹配的设置项，可点击搜索框右侧 × 清空过滤条件。";
      groupsList.appendChild(empty);
    }
  }

  function renderAll() {
    renderHeaderAndNav();
    renderParams();
  }

  return { renderAll, renderHeaderAndNav, renderParams };
}
