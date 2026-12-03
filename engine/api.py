# SPDX-License-Identifier: GPL-3.0-only
"""ComfyUI-compatible routes and single-worker queue for the embedded engine."""
import asyncio
from collections import deque
from contextlib import suppress
from dataclasses import dataclass, field
from io import BytesIO
import logging
import math
import mimetypes
from pathlib import Path
import struct
from threading import Event
import time
import traceback
from uuid import UUID, uuid4

from aiohttp import ClientError, web
from PIL import Image, ImageOps


logger = logging.getLogger(__name__)
SENSITIVE_KEYS = ("auth_token_comfy_org", "api_key_comfy_org")
MAX_HISTORY = 10000
TIMESTAMPED = {"execution_start", "execution_cached", "execution_success",
               "execution_error", "execution_interrupted"}


class ExecutionInterrupted(Exception):
    """Request cooperative interruption of the current workflow."""


def error_info(kind, message, details="", **extra_info):
    return {"type": kind, "message": message, "details": details, "extra_info": extra_info}


def reject(error, node_errors=None):
    return web.json_response({"error": error, "node_errors": node_errors or {}}, status=400)


def validate_prompt(prompt, registry, targets):
    """Return the valid output IDs and the same error envelope as ComfyUI."""
    if not isinstance(prompt, dict):
        return [], error_info("no_prompt", "No prompt provided", "No prompt provided"), {}
    outputs = []
    for node_id, node in prompt.items():
        if not isinstance(node, dict):
            node = {}
        class_type = node.get("class_type")
        meta = node.get("_meta")
        title = meta.get("title") if isinstance(meta, dict) else None
        if not isinstance(class_type, str) or class_type not in registry:
            if class_type is None:
                message = (f"Node '{title or f'ID #{node_id}'}' has no class_type. "
                           "The workflow may be corrupted or a custom node is missing.")
            else:
                title = title or class_type
                message = f"Node '{title}' not found. The custom node may not be installed."
            error = error_info("missing_node_type", message, f"Node ID '#{node_id}'",
                               node_id=node_id, class_type=class_type, node_title=title)
            return [], error, {}
        if registry[class_type].get("output_node") and (targets is None or node_id in targets):
            outputs.append(node_id)
    if not outputs:
        return [], error_info("prompt_no_outputs", "Prompt has no outputs"), {}

    node_errors = {}
    good_outputs = []
    validation = {}
    for output_id in outputs:
        failing = validate_branch(prompt, registry, output_id, validation, set())
        if not failing:
            good_outputs.append(output_id)
        for node_id, errors in failing.items():
            entry = node_errors.setdefault(node_id, {
                "errors": errors, "dependent_outputs": [], "class_type": prompt[node_id]["class_type"],
            })
            entry["dependent_outputs"].append(output_id)
    if good_outputs:
        return good_outputs, None, node_errors
    details = "\n".join(f"{error['message']}: {error['details']}"
                        for entry in node_errors.values() for error in entry["errors"])
    return [], error_info("prompt_outputs_failed_validation", "Prompt outputs failed validation",
                          details), node_errors


def validate_branch(prompt, registry, node_id, validation, visiting):
    if node_id in visiting:
        return {node_id: [error_info("dependency_cycle", "Dependency cycle detected",
                                      f"Node ID '#{node_id}'", node_id=node_id)]}
    if node_id not in validation:
        visiting.add(node_id)
        node = prompt[node_id]
        inputs = node.get("inputs")
        if not isinstance(inputs, dict):
            inputs = {}
            node["inputs"] = inputs
        info = registry[node["class_type"]].get("input", {})
        errors = []
        upstream = {}
        for category in ("required", "optional"):
            for name, spec in info.get(category, {}).items():
                if name in inputs:
                    error, source = validate_input(name, inputs, spec, prompt, registry)
                    if error:
                        errors.append(error)
                    if source is not None:
                        upstream.update(validate_branch(prompt, registry, source, validation, visiting))
                elif category == "required":
                    errors.append(error_info("required_input_missing", "Required input is missing",
                                             name, input_name=name))
        if errors:
            upstream[node_id] = errors
        validation[node_id] = upstream
        visiting.remove(node_id)
    return validation[node_id]


def validate_input(name, inputs, spec, prompt, registry):
    input_type = spec[0]
    options = spec[1] if len(spec) > 1 else {}
    value = inputs[name]
    extra = {"input_name": name, "input_config": (input_type, options)}
    if isinstance(value, list):
        if len(value) != 2 or not isinstance(value[0], str) or type(value[1]) is not int:
            return error_info("bad_linked_input",
                              "Bad linked input, must be a length-2 list of [node_id, slot_index]",
                              name, **extra, received_value=value), None
        source, index = value
        returns = registry[prompt[source]["class_type"]].get("output", []) if source in prompt else ()
        if not 0 <= index < len(returns):
            return error_info("bad_linked_input", "Bad linked input, node or slot does not exist",
                              name, **extra, received_value=value), None
        received = returns[index]
        if input_type != "*" and received != input_type:
            return error_info("return_type_mismatch", "Return type mismatch between linked nodes",
                              f"{name}, received_type({received}) mismatch input_type({input_type})",
                              **extra, received_type=received, linked_node=value), None
        return None, source

    if isinstance(value, dict) and "__value__" in value:
        value = value["__value__"]
    coerce = {"INT": int, "FLOAT": float, "STRING": str, "BOOLEAN": bool}
    try:
        if isinstance(input_type, str) and input_type in coerce:
            value = coerce[input_type](value)
            if isinstance(value, float) and not math.isfinite(value):
                raise ValueError("the number must be finite")
        inputs[name] = value
    except (TypeError, ValueError, OverflowError) as exc:
        return error_info("invalid_input_type", f"Failed to convert an input value to a {input_type} value",
                          f"{name}, {value}, {exc}", **extra, received_value=value,
                          exception_message=str(exc)), None
    if "min" in options and value < options["min"]:
        return error_info("value_smaller_than_min", f"Value {value} smaller than min of {options['min']}",
                          name, **extra, received_value=value), None
    if "max" in options and value > options["max"]:
        return error_info("value_bigger_than_max", f"Value {value} bigger than max of {options['max']}",
                          name, **extra, received_value=value), None
    # LoadImage 的清單只列 input 最上層的檔：上傳到子資料夾的（danbooru_hires/…）照 ComfyUI 的做法不比清單，
    # 執行時找不到檔再報錯（ComfyUI 是 VALIDATE_INPUTS 取代清單檢查）。
    if isinstance(input_type, (list, tuple)) and value not in input_type and not options.get("image_upload"):
        choices = list(input_type)
        list_info = repr(choices) if len(choices) <= 20 else f"(list of length {len(choices)})"
        if len(choices) > 20:
            extra["input_config"] = None
        return error_info("value_not_in_list", "Value not in list",
                          f"{name}: {value!r} not in {list_info}", **extra, received_value=value), None
    return None, None


def encode_preview(preview):
    """Encode the legacy preview frame consumed by Mochi parse_comfy_binary."""
    image_format, image, max_size = preview
    if max_size is not None:
        image = ImageOps.contain(image, (max_size, max_size), Image.Resampling.BILINEAR)
    buffer = BytesIO()
    buffer.write(struct.pack(">II", 1, 2 if image_format == "PNG" else 1))
    image.save(buffer, format=image_format, quality=95, compress_level=1)
    return buffer.getvalue()


@dataclass
class Job:
    number: int
    prompt_id: str
    prompt: dict
    extra: dict
    outputs: list
    interrupted: Event = field(default_factory=Event)
    messages: list = field(default_factory=list)
    completed: list = field(default_factory=list)
    cached: list = field(default_factory=list)
    ui_outputs: dict = field(default_factory=dict)
    node: str | None = None

    @property
    def sid(self):
        return self.extra.get("client_id")

    def queue_item(self):
        public_extra = {key: value for key, value in self.extra.items() if key not in SENSITIVE_KEYS}
        return (self.number, self.prompt_id, self.prompt, public_extra, self.outputs)


class EngineAPI:
    # Only the asyncio loop mutates queue/history/sockets. The backend runs in a worker
    # thread and schedules its events back onto the loop. The Event is thread-safe.
    def __init__(self, backend):
        self.backend = backend
        self.pending = deque()
        self.running = None
        self.history = {}
        self.number = 0
        self.sockets = {}
        self.ready = asyncio.Event()
        self.outgoing = asyncio.Queue()
        self.stopping = False
        # 執行中的工作和卸載顯存（POST /free）輪流：正在畫的那張畫完才卸，卸到一半也不會開始下一張
        self.exec_lock = asyncio.Lock()

    def queue_status(self):
        return {"exec_info": {"queue_remaining": len(self.pending) + (self.running is not None)}}

    def queue_updated(self):
        self.send("status", {"status": self.queue_status()})

    def send(self, event, payload, sid=None):
        self.outgoing.put_nowait((event, payload, sid))

    async def publish(self):
        while True:
            event, payload, sid = await self.outgoing.get()
            sockets = tuple(self.sockets.values()) if sid is None else (self.sockets.get(sid),)
            await asyncio.gather(*(self.send_to_socket(ws, event, payload) for ws in sockets if ws and not ws.closed))

    @staticmethod
    async def send_to_socket(ws, event, payload):
        with suppress(ClientError, ConnectionError, RuntimeError):
            if event is None:
                await ws.send_bytes(payload)
            else:
                await ws.send_json({"type": event, "data": payload})

    async def lifecycle(self, _app):
        worker = asyncio.create_task(self.work())
        publisher = asyncio.create_task(self.publish())
        try:
            yield
        finally:
            self.stopping = True
            self.pending.clear()
            if self.running is not None:
                self.interrupt_running()
            self.ready.set()
            try:
                await worker
                close_backend = getattr(self.backend, "close", None)
                if close_backend is not None:
                    await asyncio.to_thread(close_backend)
            finally:
                publisher.cancel()
                with suppress(asyncio.CancelledError):
                    await publisher

    async def close_sockets(self, _app):
        await asyncio.gather(*(ws.close(code=1001, message=b"Engine shutdown")
                               for ws in tuple(self.sockets.values())))

    async def websocket(self, request):
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        sid = request.query.get("clientId") or uuid4().hex
        previous = self.sockets.pop(sid, None)
        if previous is not None:
            await previous.close(code=1001, message=b"Session reconnected")
        self.sockets[sid] = ws
        try:
            await self.send_to_socket(ws, "status", {"status": self.queue_status(), "sid": sid})
            if self.running and self.running.sid == sid and self.running.node is not None:
                await self.send_to_socket(ws, "executing", {"node": self.running.node})
            async for _ in ws:
                pass
        finally:
            if self.sockets.get(sid) is ws:
                self.sockets.pop(sid)
        return ws

    async def work(self):
        while not self.stopping:
            await self.ready.wait()
            while self.pending and not self.stopping:
                async with self.exec_lock:
                    if not self.pending or self.stopping:
                        break
                    self.running = self.pending.popleft()
                    self.queue_updated()
                    await self.run_job(self.running)
                    after_job = getattr(self.backend, "after_job", None)
                    if after_job is not None:
                        try:
                            await asyncio.to_thread(after_job)
                        except Exception:
                            logger.exception("Post-workflow cleanup failed")
            self.ready.clear()

    def emit(self, job, event, payload, preview=None):
        data = {**payload, "prompt_id": job.prompt_id}
        if event == "node_finished":
            job.completed.append(data["node"])
            return
        if event == "executing":
            job.node = data["node"]
        if event == "execution_cached":
            job.cached = data["nodes"]
        if event == "executed":
            job.ui_outputs[data["node"]] = data["output"]
        if event in TIMESTAMPED:
            data["timestamp"] = int(time.time() * 1000)
            job.messages.append((event, data))
        if job.sid is not None or event in ("progress", "execution_interrupted"):
            self.send(event, data, sid=job.sid)
            if preview is not None:
                try:
                    self.send(None, encode_preview(preview), sid=job.sid)
                except (OSError, ValueError):
                    logger.warning("Could not encode workflow preview", exc_info=True)

    async def run_job(self, job):
        self.emit(job, "execution_start", {})
        loop = asyncio.get_running_loop()

        def relay(event, payload, preview=None):
            loop.call_soon_threadsafe(self.emit, job, event, payload, preview)

        backend_done = asyncio.Event()

        def execute():
            try:
                return self.backend.execute(job.prompt, job.extra, relay, job.interrupted,
                                            output_ids=job.outputs)
            finally:
                loop.call_soon_threadsafe(backend_done.set)

        failure = None
        outputs = None
        try:
            outputs = await asyncio.to_thread(execute)
        except Exception as exc:
            failure = exc
        # A fast thread can finish before to_thread first yields. The marker is
        # enqueued after all its emissions, so terminal state always sees them.
        await backend_done.wait()
        interrupted = job.interrupted.is_set() or isinstance(failure, ExecutionInterrupted)
        success = failure is None and not interrupted
        if success:
            self.emit(job, "execution_success", {})
        else:
            node = job.prompt.get(job.node, {})
            data = {"node_id": job.node, "node_type": node.get("class_type"), "executed": job.completed}
            if interrupted:
                self.emit(job, "execution_interrupted", data)
            else:
                klass = type(failure)
                qualified = klass.__qualname__
                if klass.__module__ != "builtins":
                    qualified = f"{klass.__module__}.{qualified}"
                data.update(exception_type=qualified, exception_message=str(failure),
                            traceback=traceback.format_tb(failure.__traceback__),
                            current_inputs={key: [value] for key, value in node.get("inputs", {}).items()},
                            current_outputs=list(dict.fromkeys(job.cached + job.completed)))
                logger.error("Workflow %s failed", job.prompt_id, exc_info=failure)
                self.emit(job, "execution_error", data)
        if outputs is None:
            outputs = job.ui_outputs
        while len(self.history) >= MAX_HISTORY:
            del self.history[next(iter(self.history))]
        self.history[job.prompt_id] = {
            "prompt": job.queue_item(), "outputs": outputs,
            "meta": {node_id: {"node_id": node_id, "display_node": node_id,
                               "parent_node": None, "real_node_id": node_id} for node_id in outputs},
            "status": {"status_str": "success" if success else "error",
                       "completed": success, "messages": job.messages},
        }
        self.running = None
        self.queue_updated()
        if job.sid is not None:
            self.send("executing", {"node": None, "prompt_id": job.prompt_id}, job.sid)

    async def post_prompt(self, request):
        try:
            data = await json_object(request)
        except web.HTTPBadRequest:
            return reject(error_info("no_prompt", "No prompt provided", "No prompt provided"))
        number = self.number
        self.number += 1
        supplied_id = data.get("prompt_id")
        if supplied_id is not None:
            try:
                canonical = isinstance(supplied_id, str) and str(UUID(supplied_id)) == supplied_id
            except ValueError:
                canonical = False
            if not canonical:
                return reject(error_info("invalid_prompt_id", "prompt_id must be a valid UUID",
                                         "prompt_id must be a UUID string in canonical lowercase hyphenated "
                                         "form; omit it to let the server generate one"))
        prompt_id = supplied_id or str(uuid4())
        prompt = data.get("prompt")
        targets = data.get("partial_execution_targets")
        if targets is not None and not isinstance(targets, list):
            return reject(error_info("prompt_no_outputs", "Prompt has no outputs"))
        try:
            outputs, error, node_errors = validate_prompt(prompt, self.backend.object_info(), targets)
        except RecursionError:
            return reject(error_info("prompt_outputs_failed_validation", "Prompt outputs failed validation",
                                     "The node dependency chain is too deep"))
        if error:
            return reject(error, node_errors)
        extra = data.get("extra_data", {})
        if not isinstance(extra, dict):
            return reject(error_info("invalid_extra_data", "extra_data must be an object"))
        if "client_id" in data:
            extra["client_id"] = data["client_id"]
        if extra.get("client_id") is not None and not isinstance(extra["client_id"], str):
            return reject(error_info("invalid_client_id", "client_id must be a string"))
        extra["create_time"] = int(time.time() * 1000)
        self.pending.append(Job(number, prompt_id, prompt, extra, outputs))
        self.queue_updated()
        self.ready.set()
        return web.json_response({"prompt_id": prompt_id, "number": number, "node_errors": node_errors})

    async def get_prompt(self, _request):
        return web.json_response(self.queue_status())

    async def get_queue(self, _request):
        return web.json_response({
            "queue_running": [self.running.queue_item()] if self.running else [],
            "queue_pending": [job.queue_item() for job in self.pending],
        })

    async def post_queue(self, request):
        data = await json_object(request)
        remove = deleted_ids(data)
        before = len(self.pending)
        if data.get("clear"):
            self.pending.clear()
        elif remove:
            self.pending = deque(job for job in self.pending if job.prompt_id not in remove)
        if len(self.pending) != before:
            self.queue_updated()
        return web.Response()

    def interrupt_running(self):
        self.running.interrupted.set()
        interrupt_backend = getattr(self.backend, "interrupt", None)
        if interrupt_backend is not None:
            interrupt_backend()

    async def free(self, request):
        """ComfyUI server.py 的 POST /free：unload_models 卸下模型、free_memory 連執行快取一起清。
        ComfyUI 是設旗子給 prompt worker 在兩張之間做；這裡排一個工作，跟畫圖輪流（exec_lock）。"""
        data = await json_object(request, empty=True)
        unload = bool(data.get("unload_models") or data.get("free_memory"))
        if unload:
            asyncio.create_task(self.do_free(bool(data.get("free_memory"))))
        return web.Response()

    async def do_free(self, reset_cache):
        release = getattr(self.backend, "free", None)
        if release is None:
            return
        async with self.exec_lock:
            try:
                await asyncio.to_thread(release, reset_cache)
            except Exception:
                logger.exception("Freeing memory failed")

    async def interrupt(self, request):
        data = await json_object(request, empty=True)
        target = data.get("prompt_id")
        if self.running and (not target or self.running.prompt_id == target):
            self.interrupt_running()
        return web.Response()

    async def get_history(self, request):
        prompt_id = request.match_info.get("prompt_id")
        if prompt_id is not None:
            return web.json_response({prompt_id: self.history[prompt_id]} if prompt_id in self.history else {})
        try:
            offset = int(request.query.get("offset", "-1"))
            count = int(request.query["max_items"]) if "max_items" in request.query else None
        except ValueError as exc:
            raise web.HTTPBadRequest(text="Invalid history offset or max_items") from exc
        if offset < 0:
            offset = max(0, len(self.history) - count) if count is not None else 0
        end = None if count is None else offset + max(0, count)
        return web.json_response(dict(list(self.history.items())[offset:end]))

    async def post_history(self, request):
        data = await json_object(request)
        remove = deleted_ids(data)
        if data.get("clear"):
            self.history.clear()
        for prompt_id in remove:
            self.history.pop(prompt_id, None)
        return web.Response()

    async def upload_image(self, request):
        """ComfyUI server.py 的 POST /upload/image：multipart 的 image＋subfolder／type／overwrite，存進 input（或 temp）。"""
        post = await request.post()
        image = post.get("image")
        if not image or not getattr(image, "file", None):
            return web.Response(status=400)
        kind = str(post.get("type") or "input")
        root = self.backend.output_dirs.get(kind)
        if root is None:
            return web.Response(status=400)
        subfolder = str(post.get("subfolder") or "")
        filename = Path(str(image.filename or "")).name
        if not filename:
            return web.Response(status=400)
        root = root.resolve()
        folder = (root / subfolder).resolve()
        path = (folder / filename).resolve()
        if not folder.is_relative_to(root) or not path.is_relative_to(folder):
            return web.Response(status=400)
        overwrite = str(post.get("overwrite") or "").lower() in ("true", "1")
        if not overwrite:
            stem, suffix, i = path.stem, path.suffix, 1
            while path.exists():
                path = folder / f"{stem} ({i}){suffix}"
                i += 1
        folder.mkdir(parents=True, exist_ok=True)
        data = image.file.read()
        path.write_bytes(data)
        return web.json_response({"name": path.name, "subfolder": subfolder, "type": kind})

    async def object_info(self, request):
        info = self.backend.object_info()
        name = request.match_info.get("node_class")
        if name is not None:
            info = {name: info[name]} if name in info else {}
        return web.json_response(info)

    async def folder_paths(self, _request):
        return web.json_response(self.backend.folder_paths())

    async def system_stats(self, _request):
        return web.json_response(self.backend.system_stats())

    async def view(self, request):
        filename = request.query.get("filename")
        if filename is None or filename.startswith("blake3:"):
            raise web.HTTPNotFound()
        kind = request.query.get("type", "output")
        for annotation in ("output", "input", "temp"):
            suffix = f" [{annotation}]"
            if filename.endswith(suffix):
                filename, kind = filename[:-len(suffix)], annotation
                break
        if (not filename or ".." in filename or Path(filename).anchor
                or any(ord(char) < 32 or ord(char) == 127 for char in filename)):
            raise web.HTTPBadRequest()
        root = self.backend.output_dirs.get(kind)
        if root is None:
            raise web.HTTPBadRequest()
        try:
            root = root.resolve()
            parent = (root / request.query.get("subfolder", "")).resolve()
            path = (parent / Path(filename).name).resolve()
        except (ValueError, RuntimeError, OSError) as exc:
            raise web.HTTPBadRequest() from exc
        if not path.is_relative_to(root) or not parent.is_relative_to(root):
            raise web.HTTPForbidden()
        if not path.is_file():
            raise web.HTTPNotFound()
        name = Path(filename).name.replace('"', '\\"')
        headers = {"Content-Disposition": f'filename="{name}"', "X-Content-Type-Options": "nosniff"}
        preview = request.query.get("preview")
        channel = request.query.get("channel", "")
        if preview is not None or channel in ("rgb", "a"):
            try:
                return render_view(path, preview, channel, headers)
            except (OSError, ValueError) as exc:
                raise web.HTTPBadRequest(text="Invalid image preview") from exc
        mime = mimetypes.guess_type(path.name)[0]
        if mime not in {"image/png", "image/jpeg", "image/webp", "image/gif"}:
            mime = "application/octet-stream"
            headers["Content-Disposition"] = f"attachment; {headers['Content-Disposition']}"
        headers["Content-Type"] = mime
        return web.FileResponse(path, headers=headers)


def render_view(path, preview, channel, headers):
    buffer = BytesIO()
    with Image.open(path) as image:
        if preview is not None:
            parts = preview.split(";")
            image_format = "jpeg" if parts[0] == "jpeg" and "a" not in channel else "webp"
            quality = int(parts[-1]) if parts[-1].isdigit() else 90
            if image_format == "jpeg" or channel == "rgb":
                image = image.convert("RGB")
            image.save(buffer, format=image_format, quality=quality)
        else:
            image_format = "png"
            if channel == "a":
                alpha = image.convert("RGBA").getchannel("A")
                image = Image.new("RGBA", image.size)
                image.putalpha(alpha)
            else:
                image = image.convert("RGB")
            image.save(buffer, format="PNG")
    return web.Response(body=buffer.getvalue(), content_type=f"image/{image_format}", headers=headers)


async def json_object(request, *, empty=False):
    try:
        data = await request.json()
    except (ValueError, TypeError) as exc:
        if empty and not await request.read():
            return {}
        raise web.HTTPBadRequest(text="Expected a JSON object") from exc
    if not isinstance(data, dict):
        raise web.HTTPBadRequest(text="Expected a JSON object")
    return data


def deleted_ids(data):
    delete = data.get("delete", [])
    if not isinstance(delete, list) or any(not isinstance(item, str) for item in delete):
        raise web.HTTPBadRequest(text="delete must be an array of prompt IDs")
    return set(delete)


def create_app(backend, *, cors=None):
    """Create an aiohttp app. The injected backend executes one workflow at a time."""
    api = EngineAPI(backend)

    @web.middleware
    async def cors_middleware(request, handler):
        response = web.Response() if request.method == "OPTIONS" else await handler(request)
        response.headers.update({
            "Access-Control-Allow-Origin": cors,
            "Access-Control-Allow-Methods": "POST, GET, DELETE, PUT, OPTIONS, PATCH",
            "Access-Control-Allow-Headers": "Content-Type, Authorization",
            "Access-Control-Allow-Credentials": "true",
        })
        return response

    # 上傳要放大的原圖（ComfyUI 預設上限 100 MB；aiohttp 預設只收 1 MB）
    app = web.Application(middlewares=[cors_middleware] if cors is not None else [], client_max_size=100 * 1024 * 1024)
    app.cleanup_ctx.append(api.lifecycle)
    app.on_shutdown.append(api.close_sockets)
    app.add_routes([
        web.post("/prompt", api.post_prompt), web.get("/prompt", api.get_prompt),
        web.get("/history", api.get_history), web.get("/history/{prompt_id}", api.get_history),
        web.post("/history", api.post_history), web.get("/queue", api.get_queue),
        web.post("/queue", api.post_queue), web.post("/interrupt", api.interrupt), web.post("/free", api.free),
        web.get("/view", api.view), web.post("/upload/image", api.upload_image),
        web.get("/system_stats", api.system_stats),
        web.get("/object_info", api.object_info), web.get("/object_info/{node_class}", api.object_info),
        web.get("/internal/folder_paths", api.folder_paths), web.get("/ws", api.websocket),
    ])
    return app
