export function initHeader({ el, getState, onSelectAccount, onOpenGlobal }) {
  el.innerHTML = `
    <div class="header-left">
      <div class="app-logo">OAS</div>
      <span class="app-title">OAS 极简控制台</span>
      <span class="status-pill">
        <span class="status-dot" id="hdrStatusDot"></span>
        <span id="hdrStatusText">空闲</span>
      </span>
    </div>
    <div class="header-mid">
      <span class="info-pill" id="hdrModePill">单任务模式</span>
      <span class="info-pill" id="hdrPidPill" style="display:none;"></span>
    </div>
    <div class="header-right">
      <div class="account-wrap">
        <span class="account-label">配置账号</span>
        <select id="hdrAccountSelect" style="width:148px;"></select>
      </div>
      <button class="btn btn-sm" id="hdrGlobalBtn" type="button">全局设置</button>
    </div>
  `;

  el.querySelector("#hdrAccountSelect").addEventListener("change", (e) => {
    onSelectAccount(e.target.value);
  });
  el.querySelector("#hdrGlobalBtn").addEventListener("click", () => {
    onOpenGlobal();
  });

  function render() {
    const { uiState, bizState } = getState();
    const dot = el.querySelector("#hdrStatusDot");
    const txt = el.querySelector("#hdrStatusText");
    dot.className = "status-dot";
    if (uiState.isStopping) {
      dot.classList.add("stopping");
      txt.textContent = "停止中";
    } else if (bizState.scriptState === 1) {
      dot.classList.add("running");
      txt.textContent = "运行中";
    } else if (bizState.scriptState === 2) {
      dot.classList.add("warning");
      txt.textContent = "异常";
    } else {
      txt.textContent = "空闲";
    }

    el.querySelector("#hdrModePill").textContent =
      uiState.runMode === "single" ? "单任务即刻模式" : "完整定时调度";

    const pidPill = el.querySelector("#hdrPidPill");
    if (bizState.desktopEnable) {
      if (bizState.desktopPid) {
        pidPill.style.display = "inline-flex";
        pidPill.textContent = `桌面端 PID: ${bizState.desktopPid}`;
      } else {
        pidPill.style.display = "inline-flex";
        pidPill.textContent = "桌面端 · 自动标题识别";
      }
    } else {
      pidPill.style.display = "none";
    }

    const sel = el.querySelector("#hdrAccountSelect");
    const curVal = bizState.activeConfig;
    const sameList =
      sel.options.length === bizState.configs.length &&
      Array.from(sel.options).every((o, i) => o.value === bizState.configs[i]);
    if (!sameList) {
      sel.replaceChildren();
      bizState.configs.forEach((c) => {
        const opt = document.createElement("option");
        opt.value = c;
        opt.textContent = c;
        sel.appendChild(opt);
      });
    }
    if (curVal && sel.value !== curVal) {
      sel.value = curVal;
    }
  }

  return { render };
}
