#!/usr/bin/env python3
"""
AirLLM bridge for Locally Uncensored.

AirLLM (https://github.com/lyogavin/airllm) runs models far larger than the
graphics card by loading one transformer layer at a time from disk. That makes
a 70B model fit on a 4 GB card, at the price of speed: expect seconds to
minutes per token, not tokens per second. Use it for models the built-in
llama.cpp engine cannot fit at all, not as a faster engine.

This file wraps AirLLM in the small OpenAI-compatible API the app already
speaks (GET /v1/models, POST /v1/chat/completions), so the app adds it like
any other local backend: Settings, Providers, Add Provider, "AirLLM".

Only the Python standard library is used for the server itself. It listens on
127.0.0.1 only, refuses a request that a web page in a browser sent, and never
sends anything anywhere except Hugging Face, when it downloads a model you
named.

Usage:
    python server.py --model Qwen/Qwen2.5-72B-Instruct [--port 8150]
                     [--compression 4bit] [--device cuda:0] [--max-length 4096]

Set AIRLLM_FAKE=1 to run without AirLLM installed (echo model, for testing
the app wiring).
"""
from __future__ import annotations

import argparse
import json
import os
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

MAX_BODY = 8 * 1024 * 1024

# Who may call. Listening on 127.0.0.1 keeps other computers out, but not a
# web page open in a browser on this one: a page can send a request to
# 127.0.0.1 too, and one generation here keeps the disk and the card busy for
# minutes. A browser names the page in the Origin header, and a page that
# points a name of its own at 127.0.0.1 sends that name as Host. The app and
# tools such as curl send neither a foreign Origin nor a foreign Host.
LOCAL_NAMES = {"127.0.0.1", "localhost", "::1", "tauri.localhost"}


def _host_name(value: str) -> str:
    value = value.strip().lower()
    if value.startswith("["):  # [::1]:8150
        return value[1:].split("]", 1)[0]
    return value.split(":", 1)[0]


def is_local_caller(host: str | None, origin: str | None) -> bool:
    if host and _host_name(host) not in LOCAL_NAMES:
        return False
    if origin is None or origin == "":
        return True
    try:
        parts = urlsplit(origin)
    except ValueError:
        return False
    if parts.scheme == "tauri":
        return (parts.hostname or "") == "localhost"
    return parts.scheme in ("http", "https") and (parts.hostname or "") in LOCAL_NAMES


class EchoModel:
    """Stand-in used with AIRLLM_FAKE=1: answers with the last user message."""

    name = "airllm-echo"

    def chat(self, messages, max_new_tokens, temperature):
        last = next((m.get("content", "") for m in reversed(messages) if m.get("role") == "user"), "")
        if isinstance(last, list):
            last = " ".join(p.get("text", "") for p in last if isinstance(p, dict))
        return f"(echo) {last}"[: max(1, max_new_tokens) * 8]


class AirModel:
    def __init__(self, model_id: str, compression: str | None, device: str | None, max_length: int):
        from airllm import AutoModel  # imported here so --help works without it

        kwargs = {}
        if compression and compression != "none":
            kwargs["compression"] = compression
        if device:
            kwargs["device"] = device
        self.model = AutoModel.from_pretrained(model_id, **kwargs)
        self.tokenizer = self.model.tokenizer
        self.name = model_id
        self.max_length = max_length
        self.device = device

    def _prompt(self, messages) -> str:
        clean = []
        for m in messages:
            content = m.get("content", "")
            if isinstance(content, list):  # OpenAI content parts: keep the text
                content = "\n".join(p.get("text", "") for p in content if isinstance(p, dict))
            clean.append({"role": m.get("role", "user"), "content": content or ""})
        if getattr(self.tokenizer, "chat_template", None):
            return self.tokenizer.apply_chat_template(clean, tokenize=False, add_generation_prompt=True)
        return "\n".join(f"{m['role']}: {m['content']}" for m in clean) + "\nassistant:"

    def chat(self, messages, max_new_tokens, temperature):
        prompt = self._prompt(messages)
        enc = self.tokenizer(
            [prompt], return_tensors="pt", return_attention_mask=False,
            truncation=True, max_length=self.max_length, padding=False,
        )
        ids = enc["input_ids"]
        try:
            import torch
            if torch.cuda.is_available() and (self.device or "cuda").startswith("cuda"):
                ids = ids.cuda()
        except Exception:
            pass
        gen_kwargs = dict(max_new_tokens=max_new_tokens, use_cache=True, return_dict_in_generate=True)
        if temperature and temperature > 0:
            gen_kwargs.update(do_sample=True, temperature=float(temperature))
        out = self.model.generate(ids, **gen_kwargs)
        seq = out.sequences[0][ids.shape[-1]:]
        return self.tokenizer.decode(seq, skip_special_tokens=True)


def make_handler(model, lock: threading.Lock):
    class Handler(BaseHTTPRequestHandler):
        server_version = "LU-AirLLM/1.0"

        def log_message(self, fmt, *args):  # quieter log: method and path only
            print(f"[airllm] {self.command} {self.path}", flush=True)

        def _json(self, code: int, body: dict):
            data = json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _refused(self) -> bool:
            if is_local_caller(self.headers.get("Host"), self.headers.get("Origin")):
                return False
            self._json(403, {"error": {"message": "this server answers only programs on this computer"}})
            return True

        def do_GET(self):
            if self._refused():
                return
            path = self.path.split("?")[0].rstrip("/")
            if path in ("/v1/models", "/models"):
                self._json(200, {"object": "list", "data": [
                    {"id": model.name, "object": "model", "created": int(time.time()), "owned_by": "airllm"}
                ]})
            elif path in ("", "/health", "/v1/health"):
                self._json(200, {"status": "ok", "model": model.name})
            else:
                self._json(404, {"error": {"message": "not found"}})

        def do_POST(self):
            if self._refused():
                return
            path = self.path.split("?")[0].rstrip("/")
            if path not in ("/v1/chat/completions", "/chat/completions"):
                self._json(404, {"error": {"message": "not found"}})
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if length <= 0 or length > MAX_BODY:
                    raise ValueError("bad body size")
                req = json.loads(self.rfile.read(length))
                messages = req.get("messages")
                if not isinstance(messages, list) or not messages:
                    raise ValueError("messages must be a non-empty list")
            except Exception as e:  # noqa: BLE001
                self._json(400, {"error": {"message": f"bad request: {e}"}})
                return

            max_new = int(req.get("max_tokens") or req.get("max_completion_tokens") or 512)
            max_new = max(1, min(max_new, 4096))
            temperature = req.get("temperature") or 0
            cid = f"chatcmpl-{uuid.uuid4().hex[:24]}"
            created = int(time.time())
            result: dict = {}

            def run():
                # One generation at a time: AirLLM streams layers from disk and
                # two runs at once would only thrash the disk.
                with lock:
                    try:
                        result["text"] = model.chat(messages, max_new, temperature)
                    except Exception as e:  # noqa: BLE001
                        result["error"] = str(e)

            worker = threading.Thread(target=run, daemon=True)
            worker.start()

            if req.get("stream"):
                # AirLLM produces the whole answer at once. Headers go out now
                # and an SSE comment every 15 s keeps the app's idle watchdog
                # from calling a slow (but healthy) generation dead.
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                try:
                    while worker.is_alive():
                        worker.join(15)
                        if worker.is_alive():
                            self.wfile.write(b": generating\n\n")
                            self.wfile.flush()
                    if "error" in result:
                        err = {"error": {"message": f"generation failed: {result['error']}"}}
                        self.wfile.write(f"data: {json.dumps(err)}\n\n".encode())
                    else:
                        for delta, finish in (({"role": "assistant", "content": result["text"]}, None), ({}, "stop")):
                            chunk = {"id": cid, "object": "chat.completion.chunk", "created": created, "model": model.name,
                                     "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}
                            self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
                    self.wfile.write(b"data: [DONE]\n\n")
                    self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError):
                    pass  # the app pressed Stop; the generation finishes in the background
                return

            worker.join()
            if "error" in result:
                self._json(500, {"error": {"message": f"generation failed: {result['error']}"}})
                return
            text = result["text"]
            self._json(200, {
                "id": cid, "object": "chat.completion", "created": created, "model": model.name,
                "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
            })

    return Handler


def main():
    ap = argparse.ArgumentParser(description="OpenAI-compatible AirLLM server for Locally Uncensored")
    ap.add_argument("--model", default=os.environ.get("AIRLLM_MODEL", ""), help="Hugging Face repo id or local folder")
    ap.add_argument("--port", type=int, default=int(os.environ.get("AIRLLM_PORT", "8150")))
    ap.add_argument("--compression", default=os.environ.get("AIRLLM_COMPRESSION", "4bit"),
                    choices=["4bit", "8bit", "none"], help="block-wise weight compression, 4bit is fastest")
    ap.add_argument("--device", default=os.environ.get("AIRLLM_DEVICE") or None, help="e.g. cuda:0, cpu, mps")
    ap.add_argument("--max-length", type=int, default=4096, help="prompt tokens kept (older text is cut)")
    args = ap.parse_args()

    if os.environ.get("AIRLLM_FAKE") == "1":
        model = EchoModel()
    else:
        if not args.model:
            ap.error("--model is required (for example Qwen/Qwen2.5-72B-Instruct)")
        print(f"[airllm] loading {args.model} (first run splits the model into layers, this takes a while)", flush=True)
        model = AirModel(args.model, args.compression, args.device, args.max_length)

    srv = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(model, threading.Lock()))
    print(f"[airllm] ready on http://127.0.0.1:{args.port}/v1 serving {model.name}", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
