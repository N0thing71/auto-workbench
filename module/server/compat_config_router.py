# This Python file uses the following encoding: utf-8
from __future__ import annotations

import copy
import json
import re
from pathlib import Path
from typing import Any, get_args, get_origin
from urllib.parse import quote

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, ValidationError, create_model

from module.config.config_model import ConfigModel
from module.config.utils import convert_to_underscore, read_file, write_file
from module.logger import logger
from module.server.api_logger import ApiLoggingRoute
from module.server.main_manager import mm


CONFIG_NAME_RESERVED_CHARS = set('/\\:*?"<>|')
CONFIG_TASK_TRANSFER_EXCLUDED_KEYS = {
    "config_name",
    "running_task",
}
CONFIG_REDACTION_VALUE = "XXX"
CONFIG_REDACTION_PATHS = (
    "wanted_quests.wanted_quests_config.invite_friend_name",
    "*.invite_config.friend_list",
    "script.error.notify_config",
    "global_game.server.password",
    "script.device.serial",
    "script.device.handle",
    "script.device.emulatorinfo_name",
    "script.device.emulatorinfo_path",
    "find_jade.sup_account_list_*.account",
    "find_jade.sup_account_list_*.account_alias",
)
CONFIG_REDACTION_KEYS = {
    "password",
    "token",
    "access_token",
    "cookie",
    "authorization",
}


class ConfigNameError(ValueError):
    """配置名称不合法。"""


class ConfigAlreadyExistsError(FileExistsError):
    """导入目标配置已存在。"""


class ConfigNotFoundError(FileNotFoundError):
    """配置文件不存在。"""


class ConfigJsonError(ValueError):
    """配置 JSON 无法解析。"""


class ConfigTaskError(ValueError):
    """配置任务名称或任务 JSON 不合法。"""


class ConfigValidationError(ValueError):
    """配置内容不符合当前 ConfigModel。"""

    def __init__(self, fields: list[dict[str, str]]) -> None:
        super().__init__("Config validation failed")
        self.fields = fields


_COMPAT_CONFIG_MODEL = create_model(
    "_CompatConfigModel",
    __config__=ConfigModel.model_config,
    **{k: (v.annotation, v) for k, v in ConfigModel.model_fields.items()},
)


class ConfigTransferManager:
    @staticmethod
    def config_dir() -> Path:
        return Path.cwd() / "config"

    @staticmethod
    def config_path(name: str) -> Path:
        return ConfigTransferManager.config_dir() / f"{name}.json"

    @staticmethod
    def validate_config_name(name: str, *, allow_template: bool = True) -> str:
        name = (name or "").strip()
        if not name:
            raise ConfigNameError("Config name is required")
        if not allow_template and name == "template":
            raise ConfigNameError("Config name template is reserved")
        if "." in name:
            raise ConfigNameError("Config name cannot contain dots")
        if any(ch in CONFIG_NAME_RESERVED_CHARS for ch in name):
            raise ConfigNameError("Config name contains reserved path characters")
        if any(ord(ch) < 32 for ch in name):
            raise ConfigNameError("Config name contains control characters")
        return name

    @staticmethod
    def _format_validation_error(error: ValidationError) -> list[dict[str, str]]:
        fields = []
        for item in error.errors():
            loc = item.get("loc", ())
            field = ".".join(str(part) for part in loc) if loc else "__root__"
            fields.append(
                {
                    "field": field,
                    "message": item.get("msg", ""),
                    "type": item.get("type", ""),
                }
            )
        return fields

    @staticmethod
    def _format_field_error(field: str, message: str, error_type: str) -> dict[str, str]:
        return {
            "field": field,
            "message": message,
            "type": error_type,
        }

    @staticmethod
    def _is_model_type(annotation: Any) -> bool:
        return isinstance(annotation, type) and issubclass(annotation, BaseModel)

    @staticmethod
    def _list_item_model(annotation: Any) -> type[BaseModel] | None:
        origin = get_origin(annotation)
        if origin is not list:
            return None
        args = get_args(annotation)
        if not args:
            return None
        item_type = args[0]
        return item_type if ConfigTransferManager._is_model_type(item_type) else None

    @staticmethod
    def _dynamic_list_item_model(key: str, fields: dict[str, Any]) -> tuple[str, type[BaseModel]] | None:
        for field_name, field_info in fields.items():
            if not re.fullmatch(rf"{re.escape(field_name)}_\d+", key):
                continue
            item_model = ConfigTransferManager._list_item_model(field_info.annotation)
            if item_model is not None:
                return field_name, item_model
        return None

    @staticmethod
    def _join_field_path(prefix: str, key: str) -> str:
        return f"{prefix}.{key}" if prefix else key

    @staticmethod
    def _collect_unknown_field_errors(data: Any, model_type: type[BaseModel], prefix: str = "") -> list[dict[str, str]]:
        if not isinstance(data, dict):
            return []

        errors = []
        fields = model_type.model_fields
        for key, value in data.items():
            field_path = ConfigTransferManager._join_field_path(prefix, str(key))
            if key == "config_name" and model_type is ConfigModel:
                continue
            if key not in fields:
                dynamic_field = ConfigTransferManager._dynamic_list_item_model(str(key), fields)
                if dynamic_field is None:
                    errors.append(
                        ConfigTransferManager._format_field_error(
                            field_path,
                            "Extra inputs are not permitted",
                            "extra_forbidden",
                        )
                    )
                    continue
                _, item_model = dynamic_field
                errors.extend(ConfigTransferManager._collect_unknown_field_errors(value, item_model, field_path))
                continue

            annotation = fields[key].annotation
            if ConfigTransferManager._is_model_type(annotation):
                errors.extend(ConfigTransferManager._collect_unknown_field_errors(value, annotation, field_path))
                continue
            item_model = ConfigTransferManager._list_item_model(annotation)
            if item_model is not None and isinstance(value, list):
                for index, item in enumerate(value):
                    errors.extend(
                        ConfigTransferManager._collect_unknown_field_errors(item, item_model, f"{field_path}.{index}")
                    )
        return errors

    @staticmethod
    def _collect_dynamic_field_validation_errors(
        data: Any,
        model_type: type[BaseModel],
        prefix: str = "",
    ) -> list[dict[str, str]]:
        if not isinstance(data, dict):
            return []

        errors = []
        fields = model_type.model_fields
        for key, value in data.items():
            field_path = ConfigTransferManager._join_field_path(prefix, str(key))
            dynamic_field = ConfigTransferManager._dynamic_list_item_model(str(key), fields)
            if dynamic_field is not None:
                _, item_model = dynamic_field
                try:
                    item_model(**value)
                except ValidationError as e:
                    for error in ConfigTransferManager._format_validation_error(e):
                        error["field"] = ConfigTransferManager._join_field_path(field_path, error["field"])
                        errors.append(error)
                except TypeError as e:
                    errors.append(ConfigTransferManager._format_field_error(field_path, str(e), "model_type"))
                continue

            if key not in fields:
                continue
            annotation = fields[key].annotation
            if ConfigTransferManager._is_model_type(annotation):
                errors.extend(
                    ConfigTransferManager._collect_dynamic_field_validation_errors(value, annotation, field_path)
                )
                continue
            item_model = ConfigTransferManager._list_item_model(annotation)
            if item_model is not None and isinstance(value, list):
                for index, item in enumerate(value):
                    errors.extend(
                        ConfigTransferManager._collect_dynamic_field_validation_errors(
                            item, item_model, f"{field_path}.{index}"
                        )
                    )
        return errors

    @staticmethod
    def _validate_config_model(name: str, data: dict[str, Any]) -> None:
        fields = ConfigTransferManager._collect_dynamic_field_validation_errors(data, ConfigModel)
        model_data = copy.deepcopy(data)
        model_data["config_name"] = name
        try:
            _COMPAT_CONFIG_MODEL(**model_data)
        except ValidationError as e:
            fields.extend(ConfigTransferManager._format_validation_error(e))
        if fields:
            raise ConfigValidationError(fields)

    @staticmethod
    def validate_task_key(task_name: str) -> str:
        task_key = convert_to_underscore((task_name or "").strip())
        if not task_key:
            raise ConfigTaskError("Task name is required")
        if task_key in CONFIG_TASK_TRANSFER_EXCLUDED_KEYS:
            raise ConfigTaskError(f"Task cannot be transferred: {task_key}")
        if task_key not in ConfigModel.model_fields:
            raise ConfigTaskError(f"Task not found: {task_key}")
        if not ConfigTransferManager._is_model_type(ConfigModel.model_fields[task_key].annotation):
            raise ConfigTaskError(f"Task is not transferable: {task_key}")
        return task_key

    @staticmethod
    def parse_task_json_source(
        *,
        json_text: str | None = None,
        file_content: bytes | None = None,
    ) -> dict[str, Any]:
        has_json_text = json_text is not None
        has_file_content = file_content is not None
        if has_json_text == has_file_content:
            raise ConfigJsonError("Exactly one of json_text or file must be provided")

        if has_file_content:
            try:
                text = file_content.decode("utf-8")
            except UnicodeDecodeError as e:
                raise ConfigJsonError(f"Task JSON file must be UTF-8 JSON: {e}") from e
        else:
            text = json_text

        try:
            data = json.loads(text)
        except json.JSONDecodeError as e:
            raise ConfigJsonError(f"Task JSON parse failed: {e}") from e

        if not isinstance(data, dict):
            raise ConfigJsonError("Task JSON root must be an object")
        return data

    @staticmethod
    def validate_task_import_payload(task_key: str, data: dict[str, Any]) -> dict[str, Any]:
        if len(data) != 1:
            raise ConfigJsonError("Task JSON root must contain exactly one task key")
        payload_task_key, task_value = next(iter(data.items()))
        if payload_task_key != task_key:
            raise ConfigJsonError(f"Task JSON key mismatch: expected {task_key}, got {payload_task_key}")
        if not isinstance(task_value, dict):
            raise ConfigJsonError("Task JSON value must be an object")
        return task_value

    @staticmethod
    def _prefix_validation_error(error: dict[str, str], prefix: str) -> dict[str, str]:
        field = error.get("field", "")
        error["field"] = ConfigTransferManager._join_field_path(prefix, field) if field else prefix
        return error

    @staticmethod
    def validate_task_value(task_key: str, task_value: dict[str, Any]) -> dict[str, Any]:
        task_model_type = ConfigModel.model_fields[task_key].annotation
        fields = ConfigTransferManager._collect_dynamic_field_validation_errors(task_value, task_model_type, task_key)

        try:
            task_model = task_model_type(**copy.deepcopy(task_value))
        except ValidationError as e:
            for error in ConfigTransferManager._format_validation_error(e):
                fields.append(ConfigTransferManager._prefix_validation_error(error, task_key))
            task_model = None

        if fields:
            raise ConfigValidationError(fields)
        return task_model.model_dump()

    @staticmethod
    def import_task_config(name: str, task_name: str, data: dict[str, Any]) -> tuple[str, str]:
        name = ConfigTransferManager.validate_config_name(name, allow_template=False)
        task_key = ConfigTransferManager.validate_task_key(task_name)
        file_path = ConfigTransferManager.config_path(name)
        if not file_path.exists():
            raise ConfigNotFoundError(f"Config not found: {name}")

        task_value = ConfigTransferManager.validate_task_import_payload(task_key, data)
        validated_task_value = ConfigTransferManager.validate_task_value(task_key, task_value)

        try:
            config_data = read_file(file_path)
        except json.JSONDecodeError as e:
            raise ConfigJsonError(f"Config JSON parse failed: {e}") from e
        if not isinstance(config_data, dict):
            raise ConfigJsonError("Config JSON root must be an object")
        if task_key not in config_data:
            raise ConfigNotFoundError(f"Task not found in config: {task_key}")

        new_config_data = copy.deepcopy(config_data)
        new_config_data[task_key] = validated_task_value
        ConfigTransferManager._validate_config_model(name, new_config_data)
        write_file(file_path, new_config_data)
        logger.info(f"import task {task_key} to {file_path}")
        return name, task_key

    @staticmethod
    def load_task_for_transfer(
        name: str, task_name: str, *, allow_template: bool = True
    ) -> tuple[str, str, dict[str, Any]]:
        name, data = ConfigTransferManager.load_config_for_export(name)
        if not allow_template and name == "template":
            raise ConfigNameError("Config name template is reserved")
        task_key = ConfigTransferManager.validate_task_key(task_name)
        if task_key not in data:
            raise ConfigNotFoundError(f"Task not found in config: {task_key}")
        task_value = data[task_key]
        if not isinstance(task_value, dict):
            raise ConfigJsonError("Task JSON value must be an object")
        return name, task_key, {task_key: copy.deepcopy(task_value)}

    @staticmethod
    def load_task_for_export(name: str, task_name: str) -> tuple[str, str, dict[str, Any]]:
        name, data = ConfigTransferManager.load_config_for_export(name)
        task_key = ConfigTransferManager.validate_task_key(task_name)
        if task_key not in data:
            raise ConfigNotFoundError(f"Task not found in config: {task_key}")
        redacted = ConfigTransferManager.redact_config(data)
        task_value = redacted.get(task_key)
        if not isinstance(task_value, dict):
            raise ConfigJsonError("Task JSON value must be an object")
        return name, task_key, {task_key: copy.deepcopy(task_value)}

    @staticmethod
    def import_config(name: str, data: dict[str, Any]) -> str:
        name = ConfigTransferManager.validate_config_name(name, allow_template=False)
        file_path = ConfigTransferManager.config_path(name)
        if file_path.exists():
            raise ConfigAlreadyExistsError(f"Config already exists: {name}")
        if not isinstance(data, dict):
            raise ConfigJsonError("Config JSON root must be an object")

        ConfigTransferManager._validate_config_model(name, data)
        write_file(file_path, data)
        logger.info(f"import config {name} to {file_path}")
        return name

    @staticmethod
    def load_config_for_export(name: str) -> tuple[str, dict[str, Any]]:
        name = ConfigTransferManager.validate_config_name(name, allow_template=True)
        file_path = ConfigTransferManager.config_path(name)
        if not file_path.exists():
            raise ConfigNotFoundError(f"Config not found: {name}")
        try:
            data = read_file(file_path)
        except json.JSONDecodeError as e:
            raise ConfigJsonError(f"Config JSON parse failed: {e}") from e
        if not isinstance(data, dict):
            raise ConfigJsonError("Config JSON root must be an object")
        return name, data

    @staticmethod
    def redact_config(data: dict[str, Any]) -> dict[str, Any]:
        redacted = copy.deepcopy(data)
        for rule in CONFIG_REDACTION_PATHS:
            ConfigTransferManager._redact_by_path(redacted, rule.split("."))
        ConfigTransferManager._redact_by_key(redacted)
        return redacted

    @staticmethod
    def _segment_match(key: str, segment: str) -> bool:
        if segment == "*":
            return True
        if segment.endswith("*"):
            return key.startswith(segment[:-1])
        return key == segment

    @staticmethod
    def _redact_by_path(node: Any, segments: list[str]) -> None:
        if not segments or not isinstance(node, dict):
            return
        segment = segments[0]
        is_leaf = len(segments) == 1
        for key, value in node.items():
            if not ConfigTransferManager._segment_match(str(key), segment):
                continue
            if is_leaf:
                node[key] = CONFIG_REDACTION_VALUE
            else:
                ConfigTransferManager._redact_by_path(value, segments[1:])

    @staticmethod
    def _redact_by_key(node: Any) -> None:
        if isinstance(node, dict):
            for key, value in node.items():
                if str(key).lower() in CONFIG_REDACTION_KEYS:
                    node[key] = CONFIG_REDACTION_VALUE
                else:
                    ConfigTransferManager._redact_by_key(value)
        elif isinstance(node, list):
            for item in node:
                ConfigTransferManager._redact_by_key(item)


compat_config_app = APIRouter(route_class=ApiLoggingRoute)


@compat_config_app.post("/config/import")
async def config_import(name: str = Form(...), file: UploadFile = File(...)):
    """导入脚本配置文件，上传文件名不会作为落盘名称。"""
    try:
        raw = await file.read()
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError as e:
            raise ConfigJsonError(f"Config file must be UTF-8 JSON: {e}") from e
        try:
            data = json.loads(text)
        except json.JSONDecodeError as e:
            raise ConfigJsonError(f"Config JSON parse failed: {e}") from e

        config_name = ConfigTransferManager.import_config(name, data)
        mm.add_script_file(config_name)
        return {"name": config_name, "file": f"{config_name}.json"}
    except ConfigAlreadyExistsError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ConfigValidationError as e:
        raise HTTPException(
            status_code=400,
            detail={"message": str(e), "fields": e.fields},
        )
    except (ConfigNameError, ConfigJsonError) as e:
        raise HTTPException(status_code=400, detail=str(e))


@compat_config_app.get("/config/export")
async def config_export(name: str):
    """导出脱敏后的脚本配置文件。"""
    try:
        config_name, data = ConfigTransferManager.load_config_for_export(name)
    except ConfigNameError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except ConfigNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ConfigJsonError as e:
        raise HTTPException(status_code=400, detail=str(e))

    redacted = ConfigTransferManager.redact_config(data)
    content = json.dumps(redacted, indent=2, ensure_ascii=False, sort_keys=False, default=str)
    filename = f"{config_name}.json"
    quoted_filename = quote(filename, safe="")
    fallback_filename = "config.json"
    return Response(
        content=content,
        media_type="application/json; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{fallback_filename}"; filename*=UTF-8\'\'{quoted_filename}',
            "Cache-Control": "no-store",
        },
    )


@compat_config_app.post("/config/task/import")
async def config_task_import(
    config_name: str = Form(...),
    task_name: str = Form(...),
    json_text: str | None = Form(None),
    file: UploadFile | None = File(None),
):
    """导入单个任务配置 JSON，内容必须是 {"task_key": {...}}。"""
    try:
        file_content = await file.read() if file is not None else None
        data = ConfigTransferManager.parse_task_json_source(json_text=json_text, file_content=file_content)
        config_name, task_key = ConfigTransferManager.import_task_config(config_name, task_name, data)
        return {
            "config_name": config_name,
            "task_name": task_key,
            "file": f"{config_name}.json",
            "updated": True,
        }
    except ConfigValidationError as e:
        raise HTTPException(
            status_code=400,
            detail={"message": str(e), "fields": e.fields},
        )
    except ConfigNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except (ConfigNameError, ConfigJsonError, ConfigTaskError) as e:
        raise HTTPException(status_code=400, detail=str(e))


@compat_config_app.get("/config/task/export")
async def config_task_export(config_name: str, task_name: str):
    """导出脱敏后的单个任务配置 JSON 文件。"""
    try:
        config_name, task_key, data = ConfigTransferManager.load_task_for_export(config_name, task_name)
    except ConfigNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except (ConfigNameError, ConfigJsonError, ConfigTaskError) as e:
        raise HTTPException(status_code=400, detail=str(e))

    content = json.dumps(data, indent=2, ensure_ascii=False, sort_keys=False, default=str)
    filename = f"{config_name}-{task_key}.json"
    quoted_filename = quote(filename, safe="")
    fallback_filename = "task.json"
    return Response(
        content=content,
        media_type="application/json; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{fallback_filename}"; filename*=UTF-8\'\'{quoted_filename}',
            "Cache-Control": "no-store",
        },
    )


@compat_config_app.get("/config/task/copy-json")
async def config_task_copy_json(config_name: str, task_name: str):
    """复制单个任务配置 JSON，返回未脱敏普通 JSON。"""
    try:
        _, _, data = ConfigTransferManager.load_task_for_transfer(config_name, task_name)
        return data
    except ConfigNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except (ConfigNameError, ConfigJsonError, ConfigTaskError) as e:
        raise HTTPException(status_code=400, detail=str(e))
