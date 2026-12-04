"""Token estimation (tiktoken o200k_base with fallback) and per-model EMA calibration."""

from __future__ import annotations

import json
import math
import re
import threading
from typing import Any

from shiritaibot.i18n import LOCALES, t
from shiritaibot.prompts import prompt as prompt_text

IMAGE_TOKENS = 1600
MESSAGE_OVERHEAD = 4
CONVERSATION_OVERHEAD = 3
TOOL_CALL_OVERHEAD = 6
TOOL_SPEC_OVERHEAD = 8

# Ordered to reflect the logical structure of a model request from prefix to tail.
BREAKDOWN_ORDER = (
    "system",
    "skills",
    "tools",
    "mcpTools",
    "memory",
    "messages",
    "toolResults",
)

_CONTEXT_BLOCK_RE = re.compile(r"\n?<context\b[^>]*>[\s\S]*?</context>")
_ENCODING_LOCK = threading.Lock()
_ENCODING: Any = None
_ENCODING_TRIED = False
_SUMMARY_PREFIXES: tuple[str, ...] | None = None


def _get_encoding():
    """Lazily load tiktoken's o200k_base encoding; return None if unavailable."""
    global _ENCODING, _ENCODING_TRIED
    if _ENCODING_TRIED:
        return _ENCODING
    with _ENCODING_LOCK:
        if _ENCODING_TRIED:
            return _ENCODING
        _ENCODING_TRIED = True
        try:
            import tiktoken

            _ENCODING = tiktoken.get_encoding("o200k_base")
        except Exception:
            _ENCODING = None
        return _ENCODING


def _fallback_text_tokens(text: str) -> int:
    """Fine-grained heuristic fallback when tiktoken encoding is unavailable."""
    if not text:
        return 0
    total = 0.0
    for ch in text:
        code = ord(ch)
        if code < 128:
            if (65 <= code <= 90) or (97 <= code <= 122):
                total += 0.25
            else:
                # Digits, punctuation, whitespace, JSON/code symbols tokenize denser.
                total += 0.45
        elif 0x4E00 <= code <= 0x9FFF or 0x3400 <= code <= 0x4DBF or 0x3000 <= code <= 0x303F:
            total += 0.65
        else:
            total += 0.85
    return max(1, math.ceil(total))


def count_text_tokens(text: str) -> int:
    """Count tokens in plain text using o200k_base BPE (or fine-grained fallback)."""
    if not text:
        return 0
    encoding = _get_encoding()
    if encoding is not None:
        return len(encoding.encode(text, disallowed_special=()))
    return _fallback_text_tokens(text)


def truncate_to_tokens(text: str, max_tokens: int) -> str:
    """Truncate text so its token count does not exceed max_tokens."""
    if max_tokens <= 0 or not text:
        return ""
    encoding = _get_encoding()
    if encoding is not None:
        ids = encoding.encode(text, disallowed_special=())
        if len(ids) <= max_tokens:
            return text
        return encoding.decode(ids[:max_tokens], errors="ignore")
    if _fallback_text_tokens(text) <= max_tokens:
        return text
    lo, hi = 0, len(text)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if _fallback_text_tokens(text[:mid]) <= max_tokens:
            lo = mid
        else:
            hi = mid - 1
    return text[:lo]


def split_text_chunks(text: str, max_tokens: int) -> list[str]:
    """Split text into chunks of at most max_tokens each."""
    if not text:
        return []
    if max_tokens <= 0:
        return [text]
    encoding = _get_encoding()
    if encoding is not None:
        ids = encoding.encode(text, disallowed_special=())
        if len(ids) <= max_tokens:
            return [text]
        chunks = []
        start = 0
        while start < len(ids):
            end = min(start + max_tokens, len(ids))
            # A token can start inside a UTF-8 character. Keep its bytes together.
            while end > start and end < len(ids) and encoding.decode_single_token_bytes(ids[end])[0] & 0xC0 == 0x80:
                end -= 1
            if end == start:
                # Even a single character can require more than the requested budget.
                end = start + max_tokens
                while end < len(ids) and encoding.decode_single_token_bytes(ids[end])[0] & 0xC0 == 0x80:
                    end += 1
            chunks.append(encoding.decode(ids[start:end]))
            start = end
        return chunks
    chunks: list[str] = []
    remaining = text
    while remaining:
        part = truncate_to_tokens(remaining, max_tokens)
        if not part:
            part = remaining[:1]
        chunks.append(part)
        remaining = remaining[len(part) :]
    return chunks


def _is_image_dict(value: dict) -> bool:
    if "data" in value and value.keys() & {"media_type", "mimeType"}:
        return True
    if value.get("type") in {"image_url", "input_image", "image"}:
        return True
    if "inlineData" in value or "inline_data" in value:
        return True
    return False


def _count_value_tokens(value: Any) -> int:
    """Count tokens in structured content (strings, multimodal blocks, JSON payloads)."""
    if value is None:
        return 0
    if isinstance(value, str):
        if value.startswith("data:image/"):
            return IMAGE_TOKENS
        return count_text_tokens(value)
    if isinstance(value, (int, float, bool)):
        return count_text_tokens(str(value))
    if isinstance(value, list):
        return sum(_count_value_tokens(item) for item in value)
    if isinstance(value, dict):
        if _is_image_dict(value):
            return IMAGE_TOKENS
        # Prefer semantic text fields when present instead of serializing wrapper keys.
        if isinstance(value.get("text"), str) and set(value.keys()) <= {"type", "text", "cache_control"}:
            return count_text_tokens(value["text"])
        if isinstance(value.get("input_text"), str):
            return count_text_tokens(value["input_text"])
        return count_text_tokens(json.dumps(value, ensure_ascii=False, separators=(",", ":")))
    return count_text_tokens(str(value))


def count_message_tokens(message: dict) -> int:
    """Count tokens for a single conversation message in any supported provider format."""
    if not isinstance(message, dict):
        return _count_value_tokens(message)
    opaque = message.get("_opaque")
    if isinstance(opaque, dict):
        protocol = str(opaque.get("key", "")).partition(":")[0]
        data = opaque.get("data")
        # Structured replies replace the normalized text and tool calls on replay.
        if isinstance(data, list):
            if protocol in {"responses", "openai_subscription"}:
                return sum(count_message_tokens(item) for item in data)
            if protocol in {"anthropic", "gemini"}:
                return MESSAGE_OVERHEAD + _count_value_tokens(data)
        if protocol == "chat_completions" and isinstance(data, dict):
            message = {**message, "reasoning_content": data.get("reasoning_content")}
    total = MESSAGE_OVERHEAD
    if "content" in message:
        total += _count_value_tokens(message["content"])
    if "parts" in message:
        total += _count_value_tokens(message["parts"])
    if "name" in message and isinstance(message["name"], str):
        total += count_text_tokens(message["name"]) + 1
    if "tool_calls" in message and isinstance(message["tool_calls"], list):
        for call in message["tool_calls"]:
            if not isinstance(call, dict):
                total += _count_value_tokens(call)
                continue
            fn = call.get("function", call)
            total += TOOL_CALL_OVERHEAD + _count_value_tokens(call.get("extra_content"))
            if isinstance(fn, dict):
                total += count_text_tokens(str(fn.get("name", "")))
                args = fn.get("arguments", "")
                total += _count_value_tokens(args)
    if message.get("type") == "function_call":
        total += TOOL_CALL_OVERHEAD
        total += count_text_tokens(str(message.get("name", "")))
        total += _count_value_tokens(message.get("arguments", ""))
    if message.get("type") == "function_call_output":
        total += _count_value_tokens(message.get("output", ""))
    if message.get("reasoning_content"):
        total += _count_value_tokens(message["reasoning_content"])
    if message.get("type") == "reasoning":
        total += _count_value_tokens(message.get("encrypted_content"))
        total += _count_value_tokens(message.get("summary"))
    return total


def count_messages_tokens(messages: list[dict]) -> int:
    """Count tokens for a sequence of messages (excluding internal archive metadata)."""
    if not messages:
        return 0
    return sum(count_message_tokens(m) for m in messages) + CONVERSATION_OVERHEAD


def count_tool_tokens(tool: dict) -> int:
    """Count tokens for a single tool schema declaration."""
    if not isinstance(tool, dict):
        return _count_value_tokens(tool)
    spec = tool.get("function", tool)
    if not isinstance(spec, dict):
        return _count_value_tokens(tool)
    total = TOOL_SPEC_OVERHEAD
    for field in ("name", "description"):
        if field in spec and spec[field]:
            total += count_text_tokens(str(spec[field]))
    for schema_field in ("parameters", "input_schema"):
        if schema_field in spec and spec[schema_field]:
            total += count_text_tokens(
                json.dumps(spec[schema_field], ensure_ascii=False, separators=(",", ":"))
            )
    return total


def _iter_tools(tools: list[Any]):
    """Yield individual tool spec dicts from OpenAI, Anthropic, or Gemini tool lists."""
    for tool in tools:
        if not isinstance(tool, dict):
            continue
        nested_found = False
        for field in ("functionDeclarations", "tools"):
            if isinstance(tool.get(field), list):
                nested_found = True
                yield from _iter_tools(tool[field])
        if not nested_found:
            yield tool


def _extract_system_and_messages(body: dict) -> tuple[Any, list[Any]]:
    messages = body.get("messages", body.get("input", body.get("contents", [])))
    system = body.get("instructions") or body.get("system") or body.get("systemInstruction")
    if isinstance(messages, list):
        system_messages = [
            m for m in messages if isinstance(m, dict) and m.get("role") == "system"
        ]
        if system_messages:
            system = system_messages
            messages = [
                m for m in messages if not (isinstance(m, dict) and m.get("role") == "system")
            ]
    else:
        messages = []
    return system, messages


def _system_text_tokens(system: Any) -> int:
    if not system:
        return 0
    if isinstance(system, str):
        return count_text_tokens(system) + MESSAGE_OVERHEAD
    if isinstance(system, list):
        return sum(count_message_tokens(m) if isinstance(m, dict) and "role" in m else _count_value_tokens(m) for m in system)
    if isinstance(system, dict):
        if "parts" in system:
            return _count_value_tokens(system["parts"]) + MESSAGE_OVERHEAD
        return _count_value_tokens(system)
    return count_text_tokens(str(system))


def count_payload_tokens(body: Any) -> int:
    """Count raw estimated tokens for a complete provider request payload."""
    if not isinstance(body, dict):
        return _count_value_tokens(body)
    system, messages = _extract_system_and_messages(body)
    total = _system_text_tokens(system)
    for tool in _iter_tools(body.get("tools") or []):
        total += count_tool_tokens(tool)
    if messages:
        total += count_messages_tokens(messages)
    return total


def _summary_prefixes() -> tuple[str, ...]:
    global _SUMMARY_PREFIXES
    if _SUMMARY_PREFIXES is not None:
        return _SUMMARY_PREFIXES
    prefixes: list[str] = []
    for locale in LOCALES:
        for key in ("CONTEXT_SUMMARY_HEAD", "CONTEXT_SUMMARY_HEAD_QUERY"):
            text = prompt_text(key, locale).strip()
            if text:
                prefixes.append(text)
        exec_summary = t("agent.execution.summary", locale=locale, summary="").strip()
        if exec_summary:
            prefixes.append(exec_summary)
    _SUMMARY_PREFIXES = tuple(dict.fromkeys(prefixes))
    return _SUMMARY_PREFIXES


def _is_summary_text(text: str) -> bool:
    stripped = text.lstrip()
    return any(stripped.startswith(prefix) for prefix in _summary_prefixes())


def _split_memory_from_text(text: str) -> tuple[int, int]:
    """Return (memory_tokens, dialogue_tokens) for a single text string."""
    if not text:
        return 0, 0
    if _is_summary_text(text):
        return count_text_tokens(text), 0
    memory_tokens = 0
    dialogue_parts: list[str] = []
    last = 0
    for match in _CONTEXT_BLOCK_RE.finditer(text):
        dialogue_parts.append(text[last : match.start()])
        memory_tokens += count_text_tokens(match.group(0))
        last = match.end()
    if last == 0:
        return 0, count_text_tokens(text)
    dialogue_parts.append(text[last:])
    dialogue_text = "".join(dialogue_parts)
    return memory_tokens, count_text_tokens(dialogue_text)


def _classify_message_weights(message: dict, weights: dict[str, int]) -> None:
    """Attribute a provider message's tokens to memory, messages, or toolResults."""
    if not isinstance(message, dict):
        weights["messages"] = weights.get("messages", 0) + _count_value_tokens(message)
        return

    role = message.get("role")
    msg_type = message.get("type")

    # OpenAI chat_completions tool result or Responses function_call_output.
    if role == "tool" or msg_type == "function_call_output":
        weights["toolResults"] = weights.get("toolResults", 0) + count_message_tokens(message)
        return

    # OpenAI Responses function_call item belongs to assistant dialogue/actions.
    if msg_type == "function_call":
        weights["messages"] = weights.get("messages", 0) + count_message_tokens(message)
        return

    # Gemini contents format: {"role": ..., "parts": [...]}
    if "parts" in message and isinstance(message["parts"], list):
        mem_tok = 0
        dlg_tok = 0
        tool_tok = 0
        for part in message["parts"]:
            if isinstance(part, dict) and "functionResponse" in part:
                tool_tok += _count_value_tokens(part)
            elif isinstance(part, dict) and isinstance(part.get("text"), str) and role == "user":
                m, d = _split_memory_from_text(part["text"])
                mem_tok += m
                dlg_tok += d
            else:
                dlg_tok += _count_value_tokens(part)
        if tool_tok:
            weights["toolResults"] = weights.get("toolResults", 0) + tool_tok + (
                MESSAGE_OVERHEAD if not (mem_tok or dlg_tok) else 0
            )
        if mem_tok:
            weights["memory"] = weights.get("memory", 0) + mem_tok + (
                MESSAGE_OVERHEAD if not (dlg_tok or tool_tok) else 0
            )
        if dlg_tok or not (mem_tok or tool_tok):
            weights["messages"] = weights.get("messages", 0) + dlg_tok + MESSAGE_OVERHEAD
        return

    content = message.get("content")
    # Anthropic / OpenAI multimodal content block list.
    if isinstance(content, list):
        mem_tok = 0
        dlg_tok = 0
        tool_tok = 0
        for block in content:
            if isinstance(block, dict) and block.get("type") == "tool_result":
                tool_tok += _count_value_tokens(block)
            elif isinstance(block, dict) and isinstance(block.get("text"), str) and role == "user":
                m, d = _split_memory_from_text(block["text"])
                mem_tok += m
                dlg_tok += d
            else:
                dlg_tok += _count_value_tokens(block)
        # Add any assistant tool_calls or opaque state to dialogue.
        extra = count_message_tokens({k: v for k, v in message.items() if k != "content"}) - MESSAGE_OVERHEAD
        dlg_tok += max(0, extra)
        if tool_tok:
            weights["toolResults"] = weights.get("toolResults", 0) + tool_tok + (
                MESSAGE_OVERHEAD if not (mem_tok or dlg_tok) else 0
            )
        if mem_tok:
            weights["memory"] = weights.get("memory", 0) + mem_tok + (
                MESSAGE_OVERHEAD if not (dlg_tok or tool_tok) else 0
            )
        if dlg_tok or not (mem_tok or tool_tok):
            weights["messages"] = weights.get("messages", 0) + dlg_tok + MESSAGE_OVERHEAD
        return

    # Plain string user message: separate injected <context> blocks & summaries from dialogue.
    if role == "user" and isinstance(content, str):
        mem_tok, dlg_tok = _split_memory_from_text(content)
        if mem_tok and not dlg_tok:
            weights["memory"] = weights.get("memory", 0) + mem_tok + MESSAGE_OVERHEAD
            return
        if mem_tok:
            weights["memory"] = weights.get("memory", 0) + mem_tok
        weights["messages"] = weights.get("messages", 0) + dlg_tok + MESSAGE_OVERHEAD
        return

    weights["messages"] = weights.get("messages", 0) + count_message_tokens(message)


def _system_contains_text(system: Any, needle: str) -> bool:
    if not needle:
        return False
    if isinstance(system, str):
        return needle in system
    return json.dumps(needle, ensure_ascii=False)[1:-1] in json.dumps(system, ensure_ascii=False)


def input_breakdown(body: dict, total: int, skill_prompt: str = "") -> dict[str, int]:
    """Apportion input tokens across logical context sections in structural order."""
    system, messages = _extract_system_and_messages(body)
    weights: dict[str, int] = {}

    # 1. Prefix: system prompt and skills catalog.
    if system:
        sys_weight = _system_text_tokens(system)
        if skill_prompt and _system_contains_text(system, skill_prompt):
            skills_weight = min(sys_weight, count_text_tokens(skill_prompt))
            if skills_weight:
                weights["skills"] = skills_weight
            sys_weight -= skills_weight
        if sys_weight > 0:
            weights["system"] = sys_weight

    # 2. Tool declarations: built-in/other tools and MCP tools.
    for tool in _iter_tools(body.get("tools") or []):
        spec = tool.get("function", tool)
        name = spec.get("name", "") if isinstance(spec, dict) else ""
        category = "mcpTools" if str(name).startswith("mcp_") else "tools"
        weights[category] = weights.get(category, 0) + count_tool_tokens(tool)

    # 3. Dynamic conversation: memory injections, dialogue messages, tool results.
    for message in messages:
        _classify_message_weights(message, weights)

    ordered_keys = [key for key in BREAKDOWN_ORDER if weights.get(key, 0) > 0]
    weight_sum = sum(weights[key] for key in ordered_keys)
    if not weight_sum:
        return {"messages": total} if total else {}

    counts = {key: total * weights[key] // weight_sum for key in ordered_keys}
    remainder = total - sum(counts.values())
    for key in sorted(
        ordered_keys, key=lambda k: total * weights[k] % weight_sum, reverse=True
    )[:remainder]:
        counts[key] += 1
    return {key: counts[key] for key in ordered_keys if counts[key] > 0}


class TokenCalibrator:
    """Per-model exponential moving average (EMA) calibrator for local token estimates."""

    ALPHA = 0.25
    MIN_RAW_TOKENS = 50
    MIN_RATIO = 0.4
    MAX_RATIO = 2.5

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._stats: dict[str, dict[str, float]] = {}

    def load(self, data: dict[str, Any] | None) -> None:
        if not isinstance(data, dict):
            return
        with self._lock:
            for key, entry in data.items():
                if not isinstance(key, str) or not isinstance(entry, dict):
                    continue
                ratio = entry.get("ratio")
                samples = entry.get("samples", 1)
                if isinstance(ratio, (int, float)) and self.MIN_RATIO <= ratio <= self.MAX_RATIO:
                    self._stats[key] = {
                        "ratio": float(ratio),
                        "samples": float(max(1, int(samples))),
                    }

    def export(self) -> dict[str, dict[str, float]]:
        with self._lock:
            return {
                key: {"ratio": round(val["ratio"], 4), "samples": int(val["samples"])}
                for key, val in self._stats.items()
            }

    def ratio(self, model_key: str | None) -> float:
        if not model_key:
            return 1.0
        with self._lock:
            entry = self._stats.get(model_key)
            return entry["ratio"] if entry else 1.0

    def observe(self, model_key: str | None, raw_estimate: int, actual_tokens: int) -> float | None:
        if not model_key or raw_estimate < self.MIN_RAW_TOKENS or actual_tokens <= 0:
            return None
        sample = max(self.MIN_RATIO, min(self.MAX_RATIO, actual_tokens / raw_estimate))
        with self._lock:
            entry = self._stats.get(model_key)
            if entry is None:
                new_ratio = sample
                samples = 1.0
            else:
                new_ratio = (1.0 - self.ALPHA) * entry["ratio"] + self.ALPHA * sample
                samples = entry["samples"] + 1.0
            self._stats[model_key] = {"ratio": new_ratio, "samples": samples}
            return new_ratio

    def calibrate(self, model_key: str | None, raw_estimate: int) -> int:
        if raw_estimate <= 0:
            return 0
        factor = self.ratio(model_key)
        return max(1, round(raw_estimate * factor))
