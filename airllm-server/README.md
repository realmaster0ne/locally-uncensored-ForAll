# AirLLM backend (optional)

[AirLLM](https://github.com/lyogavin/airllm) runs models that are far too big
for your graphics card by loading one layer at a time from disk. A 70B model
can run on a 4 GB card this way.

**It is slow.** Expect seconds to minutes per token. Use it for models the
built-in LU Engine (llama.cpp) cannot fit at all. For everything that fits,
the LU Engine is much faster, especially with the speed settings in
Settings, Backends, LU Engine (flash attention, KV cache q8_0, speculative
decoding).

## Set up (Windows, macOS, Linux)

You need Python 3.10 or newer, and a fast SSD with room for the model (a 70B
model in 4-bit takes about 40 GB).

```bash
cd airllm-server
python -m venv .venv
# Windows:  .venv\Scripts\activate
# macOS/Linux:  source .venv/bin/activate
pip install -r requirements.txt
```

NVIDIA users: install the CUDA build of PyTorch first, from
<https://pytorch.org/get-started/locally/>. On a Mac, AirLLM uses MLX.

## Run

```bash
python server.py --model Qwen/Qwen2.5-72B-Instruct
```

Or double-click `start.bat` (Windows) / run `./start.sh` (macOS/Linux), which
read the model from the `AIRLLM_MODEL` environment variable.

Options: `--port 8150`, `--compression 4bit|8bit|none`, `--device cuda:0|cpu|mps`,
`--max-length 4096`. Gated Hugging Face models need `huggingface-cli login`
first; the token stays on your machine.

## Connect it to the app

Settings, Providers, Add Provider, **AirLLM (layer streaming)**. The address is
`http://127.0.0.1:8150/v1`. The model shows up in the model picker.

The server listens on your own machine only (127.0.0.1) and answers one
request at a time. Answers arrive in one piece rather than word by word.

## Test without a model

```bash
AIRLLM_FAKE=1 python server.py
```

answers every message with an echo, which is enough to check the wiring.
