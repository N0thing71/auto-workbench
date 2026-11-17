# This Python file uses the following encoding: utf-8
# @author runhey
# 脚本进程
# github https://github.com/runhey
import sys, os
import signal
import multiprocessing
from asyncio import QueueEmpty, CancelledError, sleep
from enum import Enum

from module.logger import logger
from module.server.config_manager import ConfigManager
from module.server.script_websocket import ScriptWSManager


class ScriptState(int, Enum):
    INACTIVE = 0
    RUNNING = 1
    WARNING = 2
    UPDATING = 3


class ScriptProcess(ScriptWSManager):

    def __init__(self, config_name: str) -> None:
        super().__init__()
        if config_name not in ConfigManager.all_script_files():
            raise FileNotFoundError(f'{config_name}.json not found')
        self.config_name = config_name  # config_name
        self.log_pipe_out, self.log_pipe_in = multiprocessing.Pipe(False)
        self.state_queue = multiprocessing.Queue()
        self.state: ScriptState = ScriptState.INACTIVE
        self._process = None

    def _terminate_child(self, process) -> None:
        """
        强制终止一个子进程:terminate -> kill -> 确认,全程打印 pid 便于排查
        """
        if process is None:
            return
        try:
            if not process.is_alive():
                return
            logger.warning(f'Script {self.config_name} terminating child process pid={process.pid}')
            process.terminate()
            process.join(timeout=1.0)
            if process.is_alive():
                logger.error(f'Script {self.config_name} subprocess terminate failed pid={process.pid}, kill it')
                process.kill()
                process.join(timeout=2.0)
            if process.is_alive():
                logger.error(f'Script {self.config_name} subprocess still alive after kill, pid={process.pid}')
            else:
                logger.info(f'Script {self.config_name} child process pid={process.pid} stopped')
        except Exception as e:
            logger.error(f'Script {self.config_name} stop child process error: {e}')

    def _cleanup_stale_children(self) -> None:
        """
        清理同配置名的残留孤儿子进程。

        背景:stop() 时若引用丢失(_process 为 None)或终止失败,子进程会成为孤儿
        继续运行,与新启动的脚本进程抢占同一个游戏窗口,表现为互相干扰、
        莫名其妙的 GameStuckError 等。multiprocessing 在 Windows 上为 spawn 模式,
        子进程是本服务端的直接子进程,可通过 active_children() 按进程名(=config_name)
        枚举并清理。
        """
        try:
            children = multiprocessing.active_children()
        except Exception as e:
            logger.error(f'Script {self.config_name} enumerate children error: {e}')
            return
        for child in children:
            if child.name == self.config_name and child is not self._process:
                logger.warning(f'Script {self.config_name} found stale child process pid={child.pid}, cleaning it')
                self._terminate_child(child)

    async def start(self, single_task: str | None = None):
        self.state = ScriptState.RUNNING
        await self.broadcast_state({"state": self.state, "mode": "single" if single_task else "scheduler", "single_task": single_task or ""})
        if self._process:
            logger.warning(f'Script {self.config_name} is initialized')
        if self._process and self._process.is_alive():
            logger.warning(f'Script {self.config_name} is already running and first stop it')
            await self.stop()
        # 引用丢失但仍存活的同名孤儿进程,一并清掉,防止两个脚本抢同一个游戏窗口
        self._cleanup_stale_children()
        self._process = multiprocessing.Process(target=func,
                                                args=(self.config_name, self.state_queue, self.log_pipe_in, single_task),
                                                name=self.config_name,
                                                daemon=True
                                                )
        self._process.start()

    async def stop(self):
        self.state = ScriptState.INACTIVE
        await self.broadcast_state({"state": self.state})
        process, self._process = self._process, None
        if process is None:
            logger.warning(f'Script {self.config_name} process is removed')
        else:
            self._terminate_child(process)
        # 即使引用已丢失(_process 为 None),同名孤儿进程也要清掉,
        # 否则"取消"会变成空操作,留下僵尸进程继续跑
        self._cleanup_stale_children()

    async def coroutine_broadcast_state(self):
        try:
            while 1:
                if self.state == ScriptState.INACTIVE:
                    await sleep(1)
                    continue
                await sleep(0.1)
                try:
                    if self.state in (ScriptState.RUNNING, ScriptState.WARNING) \
                            and self._process is not None and not self._process.is_alive():
                        # 进程已结束但队列尚有余留状态时，先优先清空队列再落回最终状态
                        if self.state_queue.empty():
                            exitcode = self._process.exitcode
                            final_state = ScriptState.INACTIVE if exitcode == 0 else ScriptState.WARNING
                            self._process = None
                            self.state = final_state
                            await self.broadcast_state({"state": final_state, "mode": "", "single_task": ""})
                            continue
                    if self.state_queue.empty():
                        await sleep(0.5)
                        continue
                    data = self.state_queue.get_nowait()
                    if not data:
                        await sleep(0.5)
                        continue
                    if 'state' in data:
                        if data['state'] == ScriptState.WARNING:
                            self.state = ScriptState.WARNING
                        elif data['state'] == ScriptState.INACTIVE:
                            self.state = ScriptState.INACTIVE
                            # 子进程还活着时保留引用,等它真正退出后由上面的分支统一清理。
                            # 否则引用提前丢失后,stop() 会变成空操作,留下孤儿进程
                            # 继续抢占游戏窗口(实际发生过:取消御魂任务后进程仍在跑)
                            if self._process is None or not self._process.is_alive():
                                self._process = None
                    await self.broadcast_state(data)
                except QueueEmpty as e:
                    logger.warning(f'QueueEmpty: {e}')
                    await sleep(0.5)
                    continue
                except Exception as e:
                    logger.error(f'Error: {e}')
                    continue
        except CancelledError as e:
            logger.warning(f'{self.config_name} state coroutine is cancelled')
            return

    async def coroutine_broadcast_log(self):
        try:
            while 1:
                if self.state == ScriptState.INACTIVE:
                    await sleep(1)
                    continue
                await sleep(0.05)
                try:
                    if not self.log_pipe_out.poll():
                        await sleep(0.3)
                        continue
                    log = self.log_pipe_out.recv()
                    if not log:
                        await sleep(0.5)
                        continue
                    await self.broadcast_log(log)
                except EOFError as e:
                    await sleep(0.5)
                    logger.warning(f'EOFError: {e}')
                    continue
                except Exception as e:
                    logger.error(f'Log Error: {e}')
                    continue
        except CancelledError as e:
            logger.warning(f'{self.config_name} log coroutine is cancelled')
            return


def func(config: str, state_queue: multiprocessing.Queue, log_pipe_in, single_task: str | None = None) -> None:
    def signal_handler(signum, frame):
        logger.info(f'Script {config} received signal {signum}, exiting gracefully')
        log_pipe_in.close()
        state_queue.close()
        sys.exit(0)

    signal.signal(signal.SIGTERM, signal_handler)
    signal.signal(signal.SIGINT, signal_handler)

    def start_log() -> None:
        try:
            from module.logger import set_file_logger, set_func_logger
            set_file_logger(name=config)
            set_func_logger(log_pipe_in.send)
        except Exception as e:
            logger.exception(f'Start log error')
            logger.error(f'Error: {e}')
            raise
    start_log()
    import time
    try:
        from script import Script
        script = Script(config_name=config)
        script.state_queue = state_queue
        if single_task:
            ok = script.run_single(single_task)
            state_queue.put({
                "state": ScriptState.INACTIVE if ok else ScriptState.WARNING,
                "mode": "",
                "single_task": "",
            })
            time.sleep(0.25)
            return
        script.loop()
    except SystemExit as e:
        logger.info(f'Script {config} process exit')
        logger.error(f'Error: {e}')
        state_queue.put({"state": ScriptState.WARNING})
        time.sleep(0.1)
        exit(-1)
    except Exception as e:
        logger.exception(f'Run script {config} error')
        logger.error(f'Error: {e}')
        raise


if __name__ == '__main__':
    p = ScriptProcess('oas1')
    p.start()
    from time import sleep
    sleep(10)
    logger.info(p._process.exitcode)


