# SPDX-License-Identifier: GPL-3.0-only
"""Execute validated Mochi graphs using the pinned ComfyUI inference core."""
from dataclasses import dataclass
import gc
import hashlib
import json
from pathlib import Path
import sys
import time

import torch

import comfy.memory_management
import comfy.model_management as management
from comfy.model_patcher import PromptModelTracker
import comfy.utils
from comfy.cli_args import args
from comfyui_version import __version__
import folder_paths
import latent_preview

from engine.api import ExecutionInterrupted
from engine.nodes import NODE_CLASSES, NODE_DISPLAY_NAMES


@dataclass
class NodeResult:
    signature: bytes
    values: tuple
    ui: dict | None = None


def is_link(value):
    return (
        isinstance(value, list) and len(value) == 2
        and isinstance(value[0], str) and isinstance(value[1], int)
    )


def ordered_nodes(links, output_ids):
    """Return dependencies first, visiting each branch once."""
    seen = set()
    ordered = []
    stack = [(node_id, False) for node_id in reversed(output_ids)]
    while stack:
        node_id, visited_dependencies = stack.pop()
        if visited_dependencies:
            ordered.append(node_id)
        elif node_id not in seen:
            seen.add(node_id)
            stack.append((node_id, True))
            stack.extend((source, False) for source, _ in links[node_id].values())
    return ordered


def node_info(name, cls):
    schema = cls.INPUT_TYPES()
    return {
        "input": schema,
        "input_order": {group: list(values) for group, values in schema.items()},
        "is_input_list": False,
        "output": cls.RETURN_TYPES,
        "output_is_list": [False] * len(cls.RETURN_TYPES),
        "output_name": getattr(cls, "RETURN_NAMES", cls.RETURN_TYPES),
        "name": name,
        "display_name": NODE_DISPLAY_NAMES[name],
        "description": getattr(cls, "DESCRIPTION", ""),
        "python_module": "nodes",
        "category": cls.CATEGORY,
        "output_node": getattr(cls, "OUTPUT_NODE", False),
        "has_intermediate_output": False,
        "search_aliases": getattr(cls, "SEARCH_ALIASES", []),
        **{
            key: getattr(cls, attribute)
            for key, attribute in (("output_tooltips", "OUTPUT_TOOLTIPS"), ("essentials_category", "ESSENTIALS_CATEGORY"))
            if hasattr(cls, attribute)
        },
    }


class ComfyBackend:
    def __init__(self, argv, *, cache_enabled=True):
        self.argv = argv
        self.cache_enabled = cache_enabled
        self.cache = {}
        self.instances = {}
        self.model_tracker = PromptModelTracker()
        self.last_gc = 0.0
        ram_gib = min(10.0, max(2.0, management.total_ram / 10240))
        if args.cache_ram:
            ram_gib = args.cache_ram[0]
        if args.cache_classic or args.cache_none or args.cache_lru > 0:
            ram_gib = 0.0
        self.ram_headroom = int(ram_gib * 1024 ** 3)
        self.output_dirs = {
            name: Path(path) for name, path in (
                ("output", folder_paths.get_output_directory()),
                ("temp", folder_paths.get_temp_directory()),
                ("input", folder_paths.get_input_directory()),
            )
        }

    def object_info(self):
        return {name: node_info(name, cls) for name, cls in NODE_CLASSES.items()}

    def folder_paths(self):
        return {name: list(paths) for name, (paths, _) in folder_paths.folder_names_and_paths.items()}

    def system_stats(self):
        cpu = torch.device("cpu")
        primary = management.get_torch_device()
        devices = []
        for device in dict.fromkeys([primary, *management.get_all_torch_devices()]):
            total, torch_total = management.get_total_memory(device, torch_total_too=True)
            free, torch_free = management.get_free_memory(device, torch_free_too=True)
            devices.append({
                "name": management.get_torch_device_name(device),
                "type": device.type,
                "index": device.index,
                "vram_total": total,
                "vram_free": free,
                "torch_vram_total": torch_total,
                "torch_vram_free": torch_free,
            })
        return {
            "system": {
                "os": sys.platform,
                "ram_total": management.get_total_memory(cpu),
                "ram_free": management.get_free_memory(cpu),
                "comfyui_version": __version__,
                "mochi_builtin_engine": True,
                "python_version": sys.version,
                "pytorch_version": management.torch_version,
                "embedded_python": Path(sys.executable).parent.name == "python_embeded",
                "deploy_environment": "mochi-engine",
                "argv": self.argv,
            },
            "devices": devices,
        }

    def interrupt(self):
        management.interrupt_current_processing(True)

    def after_job(self):
        # Keep allocator housekeeping outside the measured execution interval,
        # as ComfyUI's prompt_worker does.
        now = time.monotonic()
        if not self.last_gc or now - self.last_gc >= 10:
            gc.collect()
            management.soft_empty_cache()
            self.last_gc = now

    def free(self, reset_cache=True):
        """POST /free（ComfyUI main.py 的 unload_models／free_memory）：模型全部卸下、顯存還給系統。
        reset_cache 連執行快取一起清（下一張重新讀底模），不然模型物件還被快取抓著、記憶體放不掉。"""
        if reset_cache:
            self.cache.clear()
            self.instances.clear()
        management.unload_all_models()
        gc.collect()
        management.soft_empty_cache()
        self.last_gc = time.monotonic()

    def close(self):
        self.cache.clear()
        self.instances.clear()
        management.unload_all_models()
        management.soft_empty_cache()

    def execute(self, prompt, extra_data, emit, interrupted, *, output_ids):
        schemas = {name: NODE_CLASSES[name].INPUT_TYPES() for name in {node["class_type"] for node in prompt.values()}}
        accepted = {name: schema.get("required", {}) | schema.get("optional", {}) for name, schema in schemas.items()}
        links = {
            node_id: {
                name: value for name, value in node.get("inputs", {}).items()
                if name in accepted[node["class_type"]] and is_link(value)
            }
            for node_id, node in prompt.items() if isinstance(node.get("inputs"), dict)
        }
        order = ordered_nodes(links, output_ids)
        signatures = {}
        hits = {}
        current_instances = {}
        for node_id in order:
            node = prompt[node_id]
            # Keep inert extra inputs in the fingerprint, as ComfyUI does.
            inputs = {
                name: [signatures[value[0]].hex(), value[1]] if name in links[node_id] else value
                for name, value in node["inputs"].items()
            }
            payload = json.dumps((node["class_type"], inputs), sort_keys=True)
            signature = hashlib.sha256(payload.encode()).digest()
            signatures[node_id] = signature
            cached = self.cache.get(node_id)
            if cached is not None and cached.signature == signature:
                hits[node_id] = cached
            key = (node_id, node["class_type"])
            if key in self.instances:
                current_instances[key] = self.instances[key]

        # Release obsolete values before loading a different checkpoint.
        self.cache = hits.copy()
        self.instances = current_instances
        management.cleanup_models_gc()
        emit("execution_cached", {"nodes": [node_id for node_id in prompt if node_id in hits]})

        def check_interrupt():
            if interrupted.is_set():
                raise ExecutionInterrupted()
            management.throw_exception_if_processing_interrupted()

        def progress(value, total, preview_image, prompt_id=None, node_id=None):
            check_interrupt()
            emit("progress", {"value": value, "max": total, "node": node_id or current_id}, preview_image)

        current_id = None
        results = hits.copy()
        ui_outputs = {}
        management.interrupt_current_processing(False)
        self.model_tracker.start()
        latent_preview.set_preview_method(extra_data.get("preview_method"))
        comfy.utils.set_progress_bar_global_hook(progress)
        comfy.memory_management.set_ram_cache_release_state(None, self.ram_headroom)
        try:
            with torch.inference_mode():
                for current_id in self.nodes_to_execute(links, output_ids, hits, order):
                    check_interrupt()
                    result = results.get(current_id)
                    display = {"node": current_id, "display_node": current_id}
                    if result is None:
                        emit("executing", display)
                        node = prompt[current_id]
                        class_type = node["class_type"]
                        cls = NODE_CLASSES[class_type]
                        inputs = {}
                        for name, value in node["inputs"].items():
                            if name in links[current_id]:
                                inputs[name] = results[value[0]].values[value[1]]
                                self.model_tracker.add(inputs[name])
                            elif name in accepted[class_type]:
                                inputs[name] = value
                        for name, hidden in schemas[class_type].get("hidden", {}).items():
                            if hidden == "PROMPT":
                                inputs[name] = prompt
                            elif hidden == "EXTRA_PNGINFO":
                                inputs[name] = extra_data.get("extra_pnginfo")
                        key = (current_id, class_type)
                        instance = self.instances.get(key)
                        if instance is None:
                            instance = cls()
                            self.instances[key] = instance
                        value = getattr(instance, cls.FUNCTION)(**inputs)
                        result = NodeResult(
                            signatures[current_id],
                            value.get("result", ()) if isinstance(value, dict) else value,
                            value.get("ui") if isinstance(value, dict) else None,
                        )
                        results[current_id] = result
                        if self.cache_enabled:
                            self.cache[current_id] = result
                    if result.ui is not None:
                        ui_outputs[current_id] = result.ui
                        emit("executed", {**display, "output": result.ui})
                    if current_id not in hits:
                        emit("node_finished", {"node": current_id})
            return ui_outputs
        except management.InterruptProcessingException as error:
            raise ExecutionInterrupted() from error
        finally:
            comfy.memory_management.set_ram_cache_release_state(None, 0)
            self.model_tracker.end()
            if management.DISABLE_SMART_MEMORY:
                management.unload_all_models()
            if not self.cache_enabled:
                self.instances.clear()
            comfy.utils.set_progress_bar_global_hook(None)
            latent_preview.set_preview_method()

    @staticmethod
    def nodes_to_execute(links, output_ids, hits, order):
        # A cached result can satisfy dependencies without re-running their ancestors.
        needed = set()
        pending = list(output_ids)
        while pending:
            node_id = pending.pop()
            if node_id in needed:
                continue
            needed.add(node_id)
            if node_id not in hits:
                pending.extend(source for source, _ in links[node_id].values())
        return (node_id for node_id in order if node_id in needed)
