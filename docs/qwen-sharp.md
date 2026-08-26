# Qwen-Sharp chat templates

[Qwen-Sharp-Chat-Templates](https://huggingface.co/peculiar-ragdoll/Qwen-Sharp-Chat-Templates) (Apache-2.0, based on froggeric's Qwen-Fixed-Chat-Templates v22.3 + the v22.3.1 bugfix) is a drop-in Jinja chat template for Qwen 3.5/3.6/3.8 models that makes local deployments sharper and cheaper to serve:

- **Terseness system prompt** — force-appended after the user's own system prompt (never replacing it): answers lead with the answer, no preamble, keep essential steps, caveats, and specifics.
- **Thinking retention** — previous turns' `<think>` blocks stay in rendered history, avoiding amnesia/loops and keeping the prefix cache valid (faster time-to-first-token on later turns).
- **Reasoning-effort steering** — none/minimal/low/medium/high/xhigh via `chat_template_kwargs.reasoning_effort` (a bare top-level `reasoning_effort` is silently dropped by most servers).
- **Tool-call handling** — JSON/XML wire formats, argument serialization, error escalation tiers, warnings after consecutive tool failures.

## What YOLO Auto includes client-side

Settings → Model → **Sharp replies (Qwen-Sharp style)** toggles the client-side port of the terseness splice: the same answer-style contract is appended to YOLO Auto's system prompt, after (never replacing) your AGENTS.md/SOUL.md instructions. Works against any endpoint, not just Qwen — it's a prompt contract, not a wire format.

Enable it headless with `YOLO_AUTO_SHARP_MODE=on`.

## Installing the full server-side template (self-hosted endpoints)

The real template runs on your inference server — MLX, transformers, llama.cpp, LM Studio, or vLLM. YOLO Auto talks to any of them through its OpenAI-compatible endpoint setting.

```bash
# Download
hf download peculiar-ragdoll/Qwen-Sharp-Chat-Templates --local-dir ./qwen-sharp

# transformers / MLX: drop it next to the model (older runtimes also want
# the oneline variant patched into tokenizer_config.json)
cp qwen-sharp/chat_template.jinja /path/to/model/

# GGUF (no requantizing):
gguf-new-metadata --chat-template-file qwen-sharp/chat_template.jinja input.gguf output.gguf

# llama.cpp per-run:
llama-server -m model.gguf --chat-template-file qwen-sharp/chat_template.jinja --reasoning-format deepseek
```

Then point YOLO Auto at your server (Settings → API Base URL, e.g. `http://127.0.0.1:8080/v1`) and pick the served model name. Verify the template actually applied with the repo's `scripts/check_applied.py`.

## Notes

- Reasoning effort from YOLO Auto's thinking-level selector rides the request the way your server supports it; template-served Qwen expects `chat_template_kwargs` — if your gateway strips it, set effort in the gateway.
- The client-side sharp splice and the server template compose safely: both are additive prompt contracts.
