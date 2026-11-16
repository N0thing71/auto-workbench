export function initBottomBar({ el, getState, onChangeMode, onStart, onStop }) {
  el.innerHTML = `
    <div class="mode-box">
      <span class="mode-label">执行模式</span>
      <div class="segmented">
        <button class="seg-btn" type="button" data-mode="single">单任务模式（选谁跑谁）</button>
        <button class="seg-btn" type="button" data-mode="scheduler">完整定时调度（原版队列）</button>
      </div>
    </div>
    <div class="exec-btns">
      <button class="btn btn-danger" type="button" id="bbStopBtn">■ 停止</button>
      <button class="btn btn-primary" type="button" id="bbStartBtn">▶ 启动任务</button>
    </div>
  `;

  el.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => onChangeMode(btn.dataset.mode));
  });
  el.querySelector("#bbStartBtn").addEventListener("click", onStart);
  el.querySelector("#bbStopBtn").addEventListener("click", onStop);

  function render() {
    const { uiState, bizState } = getState();
    el.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === uiState.runMode);
    });

    const startBtn = el.querySelector("#bbStartBtn");
    const stopBtn = el.querySelector("#bbStopBtn");
    const st = bizState.scriptState;
    const busy = uiState.execPending;

    if (uiState.isStopping) {
      startBtn.disabled = true;
      startBtn.textContent = "▶ 启动任务";
      stopBtn.disabled = true;
      stopBtn.textContent = "停止中...";
    } else if (st === 1) {
      startBtn.disabled = true;
      startBtn.textContent = "运行中...";
      stopBtn.disabled = busy;
      stopBtn.textContent = "■ 停止";
    } else if (st === 2) {
      startBtn.disabled = busy;
      startBtn.textContent = "▶ 重新启动";
      stopBtn.disabled = true;
      stopBtn.textContent = "■ 停止";
    } else {
      startBtn.disabled = busy;
      startBtn.textContent = "▶ 启动任务";
      stopBtn.disabled = true;
      stopBtn.textContent = "■ 停止";
    }
  }

  return { render };
}
