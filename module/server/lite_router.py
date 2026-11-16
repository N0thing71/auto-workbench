# This Python file uses the following encoding: utf-8
from __future__ import annotations

import ctypes
import inspect
from ctypes import wintypes
from datetime import date
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

from module.config.config_menu import ConfigMenu
from module.config.utils import convert_to_underscore
from module.logger import logger
from module.server.i18n import I18n
from module.server.main_manager import mm
from module.server.script_process import ScriptProcess

lite_app = APIRouter()

LITE_WEB_DIR = Path(__file__).resolve().parent / "web" / "lite"
LITE_INDEX_HTML = LITE_WEB_DIR / "index.html"

# 补充上游 zh-CN.json 遗漏的字段与任务翻译，让极简控制台直接显示完整中文
LITE_EXTRA_ZH: dict[str, str] = {
    "Overview": "总览",
    "Script": "环境与通用设置",
    "Restart": "重启与登录",
    "GlobalGame": "全局游戏配置",
    "Soul Zones": "刷御魂",
    "Daily Task": "日常任务",
    "Liver Emperor Exclusive": "肝帝专属",
    "Guild": "阴阳寮",
    "Weekly Task": "每周任务",
    "Activity Task": "限时活动",
    "meta_demon": "超鬼王",
    "MetaDemon": "超鬼王",
    "meta_demon_config": "超鬼王配置",
    "meta_crafting_card": "自动合成一星鬼王卡",
    "craft_essence_help": "进入超鬼王后自动将一星梦告铃鼓合成为二星卡",
    "auto_tea": "自动喝茶",
    "auto_tea_help": "疲劳度满时自动喝茶恢复（当前上游暂未实装，开启无效）",
    "auto_shared_boss": "自动挑战共享鬼王",
    "auto_shared_boss_help": "是否自动挑战其他玩家共享给你的鬼王",
    "md_strategy_count": "自定义阵容策略数",
    "md_strategy_count_help": "针对特定 5/6 星式神配置独立阵容策略的数量；填 0 表示只用下方默认策略",
    "md_use_strategy": "启用自动切换预设队伍",
    "md_use_strategy_help": "打 5/6 星（及 1~4 星首战）时按血量阈值自动切换预设分组队伍",
    "md_default_strategy": "默认预设阵容策略",
    "md_strategies": "特定鬼王阵容策略",
    "md_match_names": "匹配式神名称",
    "md_preset_group_team_default_1": "高血量默认队伍 (组,队)",
    "md_preset_group_team_default_1_help": "鬼王血量高于阈值时使用的预设队伍，格式 组,队（如 1,1）",
    "md_preset_group_team_default_2": "低血量默认队伍 (组,队)",
    "md_preset_group_team_default_2_help": "鬼王血量低于阈值时使用的预设队伍，格式 组,队（如 1,1）",
    "md_preset_group_team_1": "高血量预设队伍 (组,队)",
    "md_preset_group_team_2": "低血量预设队伍 (组,队)",
    "pid": "客户端 PID",
    "desktop_enable_help": "开启后直接控制电脑上的阴阳师桌面端窗口（建议用管理员启动 OAS）",
    "OtherWorldTwilight": "异世光影",
    "CollectiveMissions": "寮集体任务",
    "GuildBanquet": "寮宴会",
    "DemonRetreat": "逢魔退治",
    "BudokaiTournament": "斗技大会",
    "DyeTrials": "染色试炼",
    "KittyShop": "猫猫商店",
    "MemoryScrolls": "绘卷",
    "FindJade": "寻契觅宝",
    "scheduler": "任务调度器",
    "enable": "启用任务",
    "next_run": "下次运行时间",
    "priority": "任务优先级",
    "success_interval": "成功后间隔",
    "failure_interval": "失败后间隔",
    "server_update": "服务器刷新时间",
    "delay_date": "延迟天数",
    "float_time": "随机浮动时间",
    "switch_soul": "切换御魂",
    "general_battle": "通用战斗设置",
    "invite_config": "组队邀请设置",
    "orochi_config": "御魂副本设置",
    "user_status": "组队角色",
    "leader": "队长",
    "member": "队员",
    "alone": "单刷",
    "wild": "野队(未实装)",
    "limit_time": "限制时间",
    "limit_count": "限制次数",
    "layer": "挑战层数",
    "soul_buff_enable": "开启御魂加成",
    "general_battle_config": "通用战斗设置",
    "costume_config": "庭院与界面皮肤",
    "costume_main_type": "庭院皮肤",
    "costume_main": "初语谧景",
    "costume_main_5": "枫色秋庭",
}

QUICK_TASKS = [
    "Orochi",
    "MetaDemon",
    "Exploration",
    "RealmRaid",
    "RyouToppa",
    "AreaBoss",
    "DemonEncounter",
    "EvoZone",
    "SoulZones",
    "Sougenbi",
    "GoryouRealm",
    "Hyakkiyakou",
    "DailyTrifles",
    "KekkaiUtilize",
]


class StartLiteRequest(BaseModel):
    mode: str = "single"
    task: Optional[str] = None


class BindPidRequest(BaseModel):
    pid: int


def _merged_translations() -> dict[str, str]:
    merged: dict[str, str] = {}
    merged.update(I18n.load_zh_cn())
    additions = I18n.load_additions().get("zh-CN", {})
    if isinstance(additions, dict):
        merged.update(additions)
    merged.update(LITE_EXTRA_ZH)
    return merged


def _tail_recent_logs(config_name: str, max_lines: int = 120) -> list[str]:
    today_prefix = date.today().strftime("%Y-%m-%d")
    log_path = Path.cwd() / "log" / f"{today_prefix}_{config_name}.txt"
    if not log_path.is_file():
        return []
    try:
        with open(log_path, "r", encoding="utf-8", errors="replace") as f:
            lines = f.read().splitlines()
        return lines[-max_lines:]
    except Exception:
        return []


def _process_exe_name(pid: int) -> str:
    kernel32 = ctypes.windll.kernel32
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
    if not handle:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(512)
        size = wintypes.DWORD(len(buf))
        if kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
            return Path(buf.value).name
    except Exception:
        pass
    finally:
        kernel32.CloseHandle(handle)
    return ""


@lite_app.get("/lite")
@lite_app.get("/lite/")
async def lite_index():
    if not LITE_INDEX_HTML.is_file():
        raise HTTPException(status_code=404, detail="Lite UI index.html not found")
    return FileResponse(str(LITE_INDEX_HTML), headers={"Cache-Control": "no-cache"})


@lite_app.get("/lite/api/bootstrap")
async def lite_bootstrap(config_name: Optional[str] = None):
    configs = [c for c in mm.all_script_files() if c != "template"]
    if not configs:
        configs = mm.all_script_files()
    if config_name and config_name in configs:
        active = config_name
    elif "2-1-1" in configs:
        active = "2-1-1"
    else:
        active = configs[0] if configs else "template"

    trans = _merged_translations()
    raw_menu = ConfigMenu().gui_menu_list
    categories = []
    for cat_key, task_list in raw_menu.items():
        if cat_key == "Overview":
            continue
        items = []
        for task_id in task_list:
            label = trans.get(task_id) or trans.get(convert_to_underscore(task_id)) or task_id
            items.append({"id": task_id, "label": label})
        categories.append({
            "id": cat_key,
            "label": trans.get(cat_key, cat_key),
            "tasks": items,
        })

    sp = mm.script_process.get(active)
    state = int(sp.state) if sp is not None else 0

    schedule_summary = []
    running_task = ""
    desktop_enable = False
    desktop_pid = ""
    device_serial = ""
    try:
        cfg = mm.config_cache(active)
        running_task = str(getattr(cfg.model, "running_task", "") or "")
        script_cfg = getattr(cfg.model, "script", None)
        desktop_obj = getattr(script_cfg, "desktop", None)
        device_obj = getattr(script_cfg, "device", None)
        desktop_enable = bool(getattr(desktop_obj, "enable", False))
        desktop_pid = str(getattr(desktop_obj, "pid", "") or "")
        device_serial = str(getattr(device_obj, "serial", "") or "")
        for key, val in cfg.model.model_dump().items():
            if not isinstance(val, dict) or "scheduler" not in val:
                continue
            sch = val["scheduler"]
            task_cam = cfg.model.type(key)
            schedule_summary.append({
                "id": task_cam,
                "label": trans.get(task_cam) or trans.get(key) or task_cam,
                "enable": bool(sch.get("enable", False)),
                "next_run": str(sch.get("next_run", "")),
                "priority": sch.get("priority", 5),
            })
    except Exception as e:
        logger.warning(f"[lite] failed building schedule_summary for {active}: {e}")

    return {
        "configs": configs,
        "active_config": active,
        "categories": categories,
        "quick_tasks": [t for t in QUICK_TASKS],
        "translations": trans,
        "state": state,
        "running_task": running_task,
        "desktop_enable": desktop_enable,
        "desktop_pid": desktop_pid,
        "device_serial": device_serial,
        "recent_logs": _tail_recent_logs(active),
        "schedule_summary": schedule_summary,
    }


@lite_app.post("/lite/api/{config_name}/{task}/reset_default")
async def lite_reset_task_default(config_name: str, task: str):
    if config_name not in mm.all_script_files():
        raise HTTPException(status_code=404, detail=f"Config {config_name} not found")
    cfg = mm.config_cache(config_name)
    task_key = convert_to_underscore(task)
    cur_obj = getattr(cfg.model, task_key, None)
    if cur_obj is None:
        raise HTTPException(status_code=404, detail=f"Task {task} not found")
    default_obj = type(cur_obj)()
    setattr(cfg.model, task_key, default_obj)
    cfg.model.save()
    logger.info(f"[lite] Reset {config_name}.{task_key} to default")
    return {"ok": True}


def _iter_onmyoji_processes() -> list[dict]:
    """兜底枚举当前存活的阴阳师相关进程 PID（即使窗口被最小化或跨桌面隔离也能给出 PID）。"""
    class PROCESSENTRY32W(ctypes.Structure):
        _fields_ = [
            ("dwSize", wintypes.DWORD),
            ("cntUsage", wintypes.DWORD),
            ("th32ProcessID", wintypes.DWORD),
            ("th32DefaultHeapID", ctypes.c_size_t),
            ("th32ModuleID", wintypes.DWORD),
            ("cntThreads", wintypes.DWORD),
            ("th32ParentProcessID", wintypes.DWORD),
            ("pcPriClassBase", ctypes.c_long),
            ("dwFlags", wintypes.DWORD),
            ("szExeFile", wintypes.WCHAR * 260),
        ]

    kernel32 = ctypes.windll.kernel32
    snap = kernel32.CreateToolhelp32Snapshot(0x00000002, 0)
    if snap in (0, -1, wintypes.HANDLE(-1).value):
        return []
    found = []
    try:
        entry = PROCESSENTRY32W()
        entry.dwSize = ctypes.sizeof(PROCESSENTRY32W)
        if kernel32.Process32FirstW(snap, ctypes.byref(entry)):
            while True:
                exe = str(entry.szExeFile or "")
                exe_l = exe.lower()
                if exe_l == "onmyoji.exe":
                    found.append({
                        "pid": int(entry.th32ProcessID),
                        "hwnd": 0,
                        "title": "阴阳师客户端进程（未检测到可见顶层窗口或已最小化）",
                        "exe": exe,
                        "width": 0,
                        "height": 0,
                        "is_recommended": True,
                    })
                if not kernel32.Process32NextW(snap, ctypes.byref(entry)):
                    break
    finally:
        kernel32.CloseHandle(snap)
    return found


@lite_app.get("/lite/api/desktop_windows")
async def lite_desktop_windows():
    try:
        import win32gui
        import win32process
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Desktop scan unavailable: {e}")

    desktop_titles = ("阴阳师-网易游戏", "阴阳师-MuMu模拟器专版")
    login_popup_cls = "MPAY_LOGIN"
    handles = []

    def enum_cb(hwnd, param):
        param.append(hwnd)
        return True

    try:
        win32gui.EnumWindows(enum_cb, handles)
    except Exception as e:
        logger.warning(f"[lite] EnumWindows fallback due to: {e}")

    exe_cache: dict[int, str] = {}
    results = []
    seen_pids: set[int] = set()
    for hwnd in handles:
        try:
            if not win32gui.IsWindowVisible(hwnd):
                continue
            title = win32gui.GetWindowText(hwnd) or ""
            cls = win32gui.GetClassName(hwnd) or ""
            if cls in (login_popup_cls, "IME", "MSCTFIME UI", "Progman", "Shell_TrayWnd"):
                continue
            cl, ct, cr, cb = win32gui.GetClientRect(hwnd)
            w, h = cr - cl, cb - ct
            if w < 240 or h < 180:
                continue
            _, pid = win32process.GetWindowThreadProcessId(hwnd)
            if pid not in exe_cache:
                exe_cache[pid] = _process_exe_name(pid)
            exe = exe_cache[pid]
            exe_l = exe.lower()
            is_recommended = (
                exe_l == "onmyoji.exe"
                or title in desktop_titles
                or ("阴阳师" in title and "assistant" not in exe_l)
            )
            if not title and not is_recommended:
                continue
            seen_pids.add(int(pid))
            results.append({
                "pid": int(pid),
                "hwnd": int(hwnd),
                "title": title or "(无标题窗口)",
                "exe": exe or "unknown",
                "width": int(w),
                "height": int(h),
                "is_recommended": bool(is_recommended),
            })
        except Exception:
            continue

    for proc_item in _iter_onmyoji_processes():
        if proc_item["pid"] not in seen_pids:
            results.append(proc_item)

    results.sort(key=lambda item: (not item["is_recommended"], -(item["width"] * item["height"]), item["pid"]))
    return {"windows": results}


@lite_app.post("/lite/api/{config_name}/bind_pid")
async def lite_bind_pid(config_name: str, req: BindPidRequest):
    if config_name not in mm.all_script_files():
        raise HTTPException(status_code=404, detail=f"Config {config_name} not found")
    cfg = mm.config_cache(config_name)
    desktop_obj = getattr(getattr(cfg.model, "script", None), "desktop", None)
    if desktop_obj is None:
        raise HTTPException(status_code=400, detail="当前 OAS 版本未包含桌面端模块，不支持绑定桌面端 PID")
    desktop_obj.enable = True
    if hasattr(desktop_obj, "pid"):
        desktop_obj.pid = str(req.pid)
    cfg.model.script.device.screenshot_method = "window_background"
    cfg.model.script.device.control_method = "window_message"
    cfg.model.save()
    return {"ok": True, "pid": str(req.pid)}


@lite_app.post("/lite/api/{config_name}/start")
async def lite_start(config_name: str, req: StartLiteRequest):
    if config_name not in mm.all_script_files():
        raise HTTPException(status_code=404, detail=f"Config {config_name} not found")
    if config_name not in mm.script_process:
        mm.script_process[config_name] = ScriptProcess(config_name)
    sp = mm.script_process[config_name]
    single_task = req.task if req.mode == "single" and req.task else None
    sig = inspect.signature(sp.start)
    if "single_task" in sig.parameters:
        await sp.start(single_task=single_task)
    else:
        if single_task:
            raise HTTPException(
                status_code=400,
                detail="当前 OAS 核心暂未合入单任务直跑补丁，请切换底部为「完整定时调度」模式启动",
            )
        await sp.start()
    return {"ok": True, "mode": req.mode, "task": single_task or ""}


@lite_app.post("/lite/api/{config_name}/stop")
async def lite_stop(config_name: str):
    if config_name not in mm.script_process:
        return {"ok": True}
    await mm.script_process[config_name].stop()
    return {"ok": True}
