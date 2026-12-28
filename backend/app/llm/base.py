import time
import json
import re
from abc import ABC, abstractmethod
from typing import Optional, Dict, Any, List, Tuple
from pydantic import BaseModel, Field

class LLMResponse(BaseModel):
    model_id: str
    provider: str
    raw_response: str
    parsed_json: Optional[Dict[str, Any]] = None
    is_valid_json: bool = False
    latency_ms: float = 0.0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    estimated_cost_usd: float = 0.0
    success: bool = True
    error_message: Optional[str] = None
    http_status: Optional[int] = None
    retry_after_seconds: Optional[float] = None
    is_permanent_error: bool = False

class ModelCatalogItem(BaseModel):
    id: str
    name: str
    provider: str  # "ollama", "openai", "gemini", "anthropic", "openai_compatible", "sim"
    is_local: bool
    context_window: int = 8192
    cost_per_million_input: float = 0.0
    cost_per_million_output: float = 0.0
    is_available: bool = False
    description: str = ""
    size_bytes: Optional[int] = None
    parameter_size: Optional[str] = None
    quantization_level: Optional[str] = None
    estimated_vram_gb: Optional[float] = None
    kv_bytes_per_token: Optional[float] = None
    vram_source: Optional[str] = None  # "api_show" | "heuristic"
    category: str = "texto"  # "texto" | "programacion" | "imagenes" | "omnimodales"
    billing_tier: Optional[str] = None  # "free" | "paid" | None
    rpm_limit: Optional[int] = None
    tpm_limit: Optional[int] = None
    thinking_values: Optional[List[Any]] = None
    thinking_default: Optional[Any] = None
    family: Optional[str] = None

DEFAULT_NULL_TOKENS = {
    "blank", "none", "null", "n/a", "[]", '""', "['-']", "-", "",
    "empty", "nil", "ninguno", "ninguna", "vacío", "vacio", "sin datos",
    "(blank)", "(none)", "(null)", "(n/a)", "(empty)", "(nil)", "(ninguno)", "(ninguna)",
}


def _strip_md_emphasis(value: str) -> str:
    """Strip outer Markdown emphasis wrappers (**x**, __x__, *x*, _x_, `x`) without touching inner text."""
    s = value.strip()
    while len(s) >= 2:
        if (s.startswith("**") and s.endswith("**")) or (s.startswith("__") and s.endswith("__")):
            s = s[2:-2].strip()
        elif (s.startswith("*") and s.endswith("*")) or (s.startswith("`") and s.endswith("`")):
            s = s[1:-1].strip()
        elif s.startswith("_") and s.endswith("_") and "_" not in s[1:-1]:
            s = s[1:-1].strip()
        else:
            break
    return s


def _strip_value_wrappers(value: str) -> str:
    """Strip outer quotes and Markdown emphasis wrappers around an extracted scalar/list fragment."""
    s = _strip_md_emphasis(value.strip())
    s = s.strip(" \"'\u201c\u201d\u2018\u2019")
    return _strip_md_emphasis(s)


def _is_null_token(value: str, null_set: set) -> bool:
    """Check if a value is effectively empty/null after stripping Markdown/parens/quotes."""
    s = _strip_value_wrappers(value).lower()
    if not s or s in null_set:
        return True
    if s.startswith("(") and s.endswith(")"):
        inner = s[1:-1].strip()
        if not inner or inner in null_set:
            return True
        if re.match(r"^(?:no\b|none\b|sin\b|ning[uú]n)", inner):
            return True
    return False


def _clean_list_entry(raw_entry: str, null_set: set) -> str:
    """
    Format-agnostic cleaner for a single extracted list item.
    Handles Markdown emphasis, quotes (straight/curly), and trailing parenthetical annotations
    such as: *"Some quoted span"* (favorable discovery) -> Some quoted span
    """
    s = raw_entry.strip()
    if not s or _is_null_token(s, null_set):
        return ""
    # Handle quoted span with optional emphasis and optional trailing parenthetical annotation
    quoted_m = re.match(
        r'^(?:\*\*|__|\*|_)?["\u201c](.+?)["\u201d](?:\*\*|__|\*|_)?(?:[ \t]*\([^)\r\n]{1,120}\))?[ \t]*$',
        s,
    )
    if quoted_m:
        cleaned_q = quoted_m.group(1).strip()
        return "" if _is_null_token(cleaned_q, null_set) else cleaned_q
    # Strip trailing horizontal-rule markers if accidentally attached
    s = re.sub(r"[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$", "", s).strip()
    cleaned = _strip_value_wrappers(s)
    if not cleaned or _is_null_token(cleaned, null_set):
        return ""
    return cleaned


def _extract_enum_options(schema_def: Any) -> Optional[List[str]]:
    """Extracts allowed options from schema descriptors like 'string (Positive | Negative | Neutral)'."""
    if not isinstance(schema_def, str):
        return None
    m = re.search(r"\(([^()]*\|[^()]*)\)", schema_def)
    if not m:
        return None
    opts = [o.strip() for o in m.group(1).split("|") if o.strip()]
    return opts if len(opts) >= 2 else None


def _validate_against_enum(raw_val: Any, options: List[str], null_set: set) -> Tuple[str, Optional[str]]:
    """Validates and normalizes a scalar value against an allowed enum option list."""
    if raw_val is None:
        return "blank", None
    candidate = str(raw_val).strip(" \"'.,;")
    if not candidate or candidate.lower() in null_set:
        return "blank", None
    lookup = {opt.lower(): opt for opt in options}
    if candidate.lower() in lookup:
        return lookup[candidate.lower()], None
    return candidate, f"Valor '{candidate}' no pertenece al conjunto permitido ({' | '.join(options)})"


def _validate_against_custom_type(
    raw_val: Any,
    schema_def: Any,
    format_types: Dict[str, Any],
    null_set: set,
) -> Tuple[Any, Optional[str]]:
    """Validates and casts a scalar value against user-defined custom types in output_format_config."""
    if not isinstance(schema_def, str) or not format_types:
        return raw_val, None
    key_clean = schema_def.strip().lower()
    # Match exact type name in format_types (e.g. "date", "percentage", "rating_1_5")
    type_spec = None
    matched_name = None
    for tname, tcfg in format_types.items():
        if tname.strip().lower() == key_clean and isinstance(tcfg, dict):
            type_spec = tcfg
            matched_name = tname
            break
    if not type_spec or matched_name in ("string", "number", "boolean", "array", "enum"):
        return raw_val, None

    if raw_val is None:
        return "blank", None
    s_val = str(raw_val).strip(" \"'")
    if not s_val or s_val.lower() in null_set:
        return "blank", None

    kind = str(type_spec.get("kind") or "scalar").lower()
    base = str(type_spec.get("base") or "string").lower()

    if kind == "regex" and type_spec.get("pattern"):
        try:
            if not re.match(str(type_spec["pattern"]), s_val):
                return s_val, f"Valor '{s_val}' no cumple el patrón de '{matched_name}'"
        except re.error:
            pass
        return s_val, None

    if kind == "range" or base == "number":
        cleaned_num = s_val
        strip_suffix = type_spec.get("strip_suffix")
        if strip_suffix and cleaned_num.endswith(str(strip_suffix)):
            cleaned_num = cleaned_num[: -len(str(strip_suffix))].strip()
        try:
            num_val = float(cleaned_num)
        except (ValueError, TypeError):
            return s_val, f"Valor '{s_val}' no es numérico válido para '{matched_name}'"
        min_v = type_spec.get("min")
        max_v = type_spec.get("max")
        if min_v is not None and num_val < float(min_v):
            return num_val, f"Valor {num_val} es menor que el mínimo ({min_v}) para '{matched_name}'"
        if max_v is not None and num_val > float(max_v):
            return num_val, f"Valor {num_val} es mayor que el máximo ({max_v}) para '{matched_name}'"
        return num_val, None

    if base == "boolean":
        return any(w in s_val.lower() for w in ("true", "si", "sí", "1", "yes")), None

    return s_val, None


def _validate_schema_enums(
    parsed: Dict[str, Any],
    output_schema: Dict[str, Any],
    null_set: set,
    prefix: str = "",
    format_types: Optional[Dict[str, Any]] = None,
) -> List[str]:
    """Validates enum and custom-typed fields in a parsed dict against output_schema."""
    errors: List[str] = []
    if not isinstance(parsed, dict) or not isinstance(output_schema, dict):
        return errors

    ftypes = format_types or {}
    dim_container = parsed.get("dimensions") if isinstance(parsed.get("dimensions"), dict) else None
    for k, schema_val in output_schema.items():
        path = f"{prefix}.{k}" if prefix else k
        if isinstance(schema_val, dict):
            sub_obj = parsed.get(k)
            if not isinstance(sub_obj, dict) and dim_container is not None:
                sub_obj = dim_container.get(k)
            if isinstance(sub_obj, dict):
                errors.extend(_validate_schema_enums(sub_obj, schema_val, null_set, prefix=path, format_types=ftypes))
        else:
            opts = _extract_enum_options(schema_val)
            if opts and k in parsed:
                norm_val, err = _validate_against_enum(parsed[k], opts, null_set)
                parsed[k] = norm_val
                if err:
                    errors.append(f"{path}: {err}")
            elif k in parsed and ftypes:
                cast_val, err = _validate_against_custom_type(parsed[k], schema_val, ftypes, null_set)
                parsed[k] = cast_val
                if err:
                    errors.append(f"{path}: {err}")
    return errors


def clean_marker_fragments(
    val: str,
    separator: str = "||",
    null_tokens: Optional[List[str]] = None,
) -> List[str]:
    """Cleans marker string split by configured separator and removes null/empty tokens."""
    if not val:
        return []
    val = _strip_md_emphasis(val.strip())
    null_set = {t.strip().lower() for t in (null_tokens or [])} | DEFAULT_NULL_TOKENS
    if _is_null_token(val, null_set):
        return []
    if val.startswith("[") and val.endswith("]"):
        try:
            parsed_list = json.loads(val)
            if isinstance(parsed_list, list):
                out = []
                for x in parsed_list:
                    cleaned = _clean_list_entry(str(x), null_set)
                    if cleaned:
                        out.append(cleaned)
                return out
        except Exception:
            val = val.strip("[]")

    sep = separator if separator else "||"
    out = []
    for f in val.split(sep):
        cleaned = _clean_list_entry(f, null_set)
        if cleaned:
            out.append(cleaned)
    return out

def extract_and_parse_json(text: str) -> Tuple[Optional[Dict[str, Any]], bool]:
    text = text.strip()
    try:
        return json.loads(text), True
    except Exception:
        pass

    match = re.search(r"```(?:json)?\s*([\s\S]*?)\s*```", text)
    if match:
        try:
            return json.loads(match.group(1).strip()), True
        except Exception:
            pass

    first_brace = text.find("{")
    last_brace = text.rfind("}")
    if first_brace != -1 and last_brace != -1 and last_brace > first_brace:
        try:
            return json.loads(text[first_brace:last_brace + 1]), True
        except Exception:
            pass

    return None, False

def parse_schema_structured_blocks(
    text: str,
    output_schema: Dict[str, Any],
    parsing_spec: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Schema-driven structured block parser.
    Matches top-level keys (or configured section aliases) from `output_schema`
    in `text`, and extracts nested fields (or scalar/list values) dynamically
    using `parsing_spec` (configurable list separators, field labels, null tokens).
    """
    dict_keys = [k for k, v in output_schema.items() if isinstance(v, dict)]
    if not dict_keys:
        return {}

    pspec = parsing_spec or {}
    fmt_cfg = pspec.get("output_format_config") if isinstance(pspec.get("output_format_config"), dict) else {}
    list_cfg = fmt_cfg.get("list_parsing") if isinstance(fmt_cfg.get("list_parsing"), dict) else {}
    syntax_cfg = fmt_cfg.get("syntax") if isinstance(fmt_cfg.get("syntax"), dict) else {}
    block_fmt = syntax_cfg.get("block_format") if isinstance(syntax_cfg.get("block_format"), dict) else {}
    raw_kv_delims = syntax_cfg.get("kv_delimiters") if isinstance(syntax_cfg.get("kv_delimiters"), list) else [":", "="]
    kv_delims = [str(d) for d in raw_kv_delims if str(d)] or [":", "="]
    kv_union = "|".join(re.escape(d) for d in sorted(kv_delims, key=len, reverse=True))
    format_types = fmt_cfg.get("types") if isinstance(fmt_cfg.get("types"), dict) else {}

    default_sep = str(pspec.get("default_list_separator") or list_cfg.get("default_separator") or "").strip()
    null_tokens = pspec.get("null_tokens") if isinstance(pspec.get("null_tokens"), list) else (
        list_cfg.get("null_tokens") if isinstance(list_cfg.get("null_tokens"), list) else None
    )
    null_set = {str(t).strip().lower() for t in (null_tokens or [])} | DEFAULT_NULL_TOKENS
    field_mappings = pspec.get("field_mappings") if isinstance(pspec.get("field_mappings"), dict) else {}

    header_lookup: Dict[str, str] = {}
    for k in dict_keys:
        header_lookup[k.lower()] = k
        sec_map = field_mappings.get(k) if isinstance(field_mappings.get(k), dict) else None
        if sec_map and sec_map.get("section_header"):
            header_lookup[str(sec_map["section_header"]).strip().lower()] = k

    escaped_headers = [re.escape(h) for h in sorted(header_lookup.keys(), key=len, reverse=True)]
    header_union = "|".join(escaped_headers)

    block_mode = str(block_fmt.get("mode") or "header_line").strip().lower()
    matches: List[Tuple[str, str]] = []

    if block_mode == "xml_tag":
        tag_name = re.escape(str(block_fmt.get("tag_name") or "block").strip())
        # Support both <key>...</key> and <block name="key">...</block>
        p_direct = rf"(?is)<({header_union})>([\s\S]*?)</\1>"
        for m in re.finditer(p_direct, text):
            matches.append((m.group(1), m.group(2)))
        if not matches:
            p_attr = rf'(?is)<{tag_name}\s+(?:name|id|key)\s*=\s*["\']({header_union})["\']\s*>([\s\S]*?)</{tag_name}>'
            for m in re.finditer(p_attr, text):
                matches.append((m.group(1), m.group(2)))
    elif block_mode == "markdown_heading":
        p_md = rf"(?im)^[ \t]*#{{1,6}}[ \t]*({header_union})\b([\s\S]*?)(?=^[ \t]*#{{1,6}}[ \t]*(?:{header_union})\b|\Z)"
        for m in re.finditer(p_md, text):
            matches.append((m.group(1), m.group(2)))
    elif block_mode == "custom_wrapper":
        c_pref = re.escape(str(block_fmt.get("custom_prefix") or "[[").strip())
        c_suff = re.escape(str(block_fmt.get("custom_suffix") or "]]").strip())
        p_wrap = rf"(?is){c_pref}({header_union}){c_suff}([\s\S]*?)(?={c_pref}/?(?:{header_union}){c_suff}|\Z)"
        for m in re.finditer(p_wrap, text):
            matches.append((m.group(1), m.group(2)))

    if not matches:
        pattern = rf"(?im)^[ \t]*({header_union})\b([\s\S]*?)(?=^[ \t]*(?:{header_union})\b|\Z)"
        for m in re.finditer(pattern, text):
            matches.append((m.group(1), m.group(2)))

    # Fallback: tolerate Markdown-wrapped standalone headers (e.g. **HEADER**, ### HEADER, **HEADER:**)
    # without matching bulleted summary lines (e.g. "- **HEADER:** Neutral").
    if not matches:
        md_hdr_line = (
            rf"^[ \t]*(?:#{{1,6}}[ \t]*)?(?:\*\*|__|\*|`)?"
            rf"({header_union})"
            rf"(?:\*\*|__|\*|`)?[ \t]*:?[ \t]*(?:\*\*|__|\*|`)?[ \t]*$"
        )
        # Also stop a section at any other standalone Markdown heading / bold summary header
        # (e.g. "### Sentiment Analysis", "**Sentiment Summary:**") so it cannot bleed into the last section.
        any_md_heading = r"^[ \t]*(?:#{1,6}[ \t]+\S|\*\*[^*\r\n]+\*\*[ \t]*:?[ \t]*$)"
        p_md_fallback = rf"(?im){md_hdr_line}([\s\S]*?)(?={md_hdr_line}|{any_md_heading}|\Z)"
        for m in re.finditer(p_md_fallback, text):
            matches.append((m.group(1), m.group(2)))

    if not matches:
        return {}

    def _extract_multiline_bullets(
        section_text: str,
        start_pos: int,
        field_sep: str,
    ) -> List[str]:
        """Collect continuation list items (bulleted, numbered, or quoted/italicized) after an empty list label."""
        items: List[str] = []
        tail = section_text[start_pos:]
        for line in tail.splitlines():
            stripped = line.strip()
            if not stripped:
                continue
            # Ignore/stop at horizontal rules
            if re.match(r"^(?:-{3,}|\*{3,}|_{3,})$", stripped):
                break
            # Stop at another field label or a standalone Markdown heading/section line
            if re.match(rf"(?i)^(?:[-*+•][ \t]+)?(?:\*\*|__|\*|`)?[A-Za-z0-9_ ]+(?:\*\*|__|\*|`)?[ \t]*(?:{kv_union})", stripped):
                break
            if re.match(r"^(?:#{1,6}[ \t]+|\*\*[^*]+\*\*[ \t]*:?[ \t]*$)", stripped):
                break
            bullet_m = re.match(r"^(?:[-*+•]|\d+[.)])[ \t]+(.+)$", stripped)
            if bullet_m:
                entry = bullet_m.group(1).strip()
            elif re.match(r'^(?:\*["\u201c]|["\u201c]|_["\u201c])', stripped):
                # Unbulleted italic/quoted continuation item (e.g. *"Some span"* (note))
                entry = stripped
            elif re.match(r"^\*\([^)]+\)\*$", stripped):
                # Standalone italic parenthetical meta-note (e.g. *(No direct negative markers)*) -> skip
                continue
            else:
                break
            if field_sep and field_sep in entry:
                items.extend(clean_marker_fragments(entry, separator=field_sep, null_tokens=null_tokens))
            elif "||" in entry:
                items.extend(clean_marker_fragments(entry, separator="||", null_tokens=null_tokens))
            else:
                entry_clean = _clean_list_entry(entry, null_set)
                if entry_clean:
                    items.append(entry_clean)
        return items

    dimensions: Dict[str, Any] = {}

    for raw_hdr, content in matches:
        raw_header = raw_hdr.lower()
        canonical_key = header_lookup.get(raw_header)
        if not canonical_key:
            continue
        sub_schema = output_schema.get(canonical_key) or {}
        section_obj: Dict[str, Any] = {}

        for sub_k, sub_def in sub_schema.items():
            full_path = f"{canonical_key}.{sub_k}"
            fmap = field_mappings.get(full_path) or field_mappings.get(sub_k) or {}
            if not isinstance(fmap, dict):
                fmap = {}
            target_label = str(fmap.get("label") or sub_k).strip()

            sub_match = re.search(rf"(?i)\b{re.escape(target_label)}\b[ \t]*(?:{kv_union})[ \t]*([^\n\r]*)", content)
            matched_md_wrapper = False
            if not sub_match:
                sub_match = re.search(
                    rf"(?i)(?:\*\*|__|\*|`)?\b{re.escape(target_label)}\b(?:\*\*|__|\*|`)?[ \t]*(?:{kv_union})[ \t]*([^\n\r]*)",
                    content,
                )
                matched_md_wrapper = bool(sub_match)
            raw_val = sub_match.group(1).strip() if sub_match else ""
            # Handle closing bold/italic wrapper right after delimiter (e.g. "- **quality:** **High**")
            prefix_before = content[:sub_match.start()] if sub_match else ""
            if raw_val:
                if prefix_before.endswith("**") and raw_val.startswith("**"):
                    raw_val = raw_val[2:].strip()
                elif prefix_before.endswith("__") and raw_val.startswith("__"):
                    raw_val = raw_val[2:].strip()
                elif prefix_before.endswith("*") and raw_val.startswith("*") and not raw_val.startswith("**"):
                    raw_val = raw_val[1:].strip()
                elif prefix_before.endswith("`") and raw_val.startswith("`"):
                    raw_val = raw_val[1:].strip()
            if matched_md_wrapper and raw_val:
                raw_val = _strip_md_emphasis(raw_val)
            elif sub_match and raw_val:
                # Handle italic/bold wrapping around the full "label: value" line (e.g. "*Sentiment: Positive*")
                # only when raw_val itself is NOT already wrapped as a complete paired token (e.g. "**High**").
                if prefix_before.endswith("**") and raw_val.endswith("**") and not raw_val.startswith("**"):
                    raw_val = raw_val[:-2].strip()
                elif prefix_before.endswith("*") and raw_val.endswith("*") and not raw_val.startswith("*"):
                    raw_val = raw_val[:-1].strip()
                elif prefix_before.endswith("__") and raw_val.endswith("__") and not raw_val.startswith("__"):
                    raw_val = raw_val[:-2].strip()
                elif prefix_before.endswith("`") and raw_val.endswith("`") and not raw_val.startswith("`"):
                    raw_val = raw_val[:-1].strip()

            if isinstance(sub_def, list):
                field_sep = str(fmap.get("list_separator") or default_sep or "").strip()
                raw_val_norm = _strip_value_wrappers(raw_val)
                if not raw_val_norm:
                    if sub_match:
                        section_obj[sub_k] = _extract_multiline_bullets(content, sub_match.end(), field_sep)
                    else:
                        section_obj[sub_k] = []
                elif _is_null_token(raw_val, null_set):
                    section_obj[sub_k] = []
                elif field_sep and field_sep in raw_val:
                    section_obj[sub_k] = clean_marker_fragments(raw_val, separator=field_sep, null_tokens=null_tokens)
                elif "||" in raw_val:
                    section_obj[sub_k] = clean_marker_fragments(raw_val, separator="||", null_tokens=null_tokens)
                elif field_sep:
                    section_obj[sub_k] = clean_marker_fragments(raw_val, separator=field_sep, null_tokens=null_tokens)
                else:
                    section_obj[sub_k] = [
                        cleaned
                        for x in raw_val.split(",")
                        if (cleaned := _clean_list_entry(x.strip("[]"), null_set))
                    ]
            elif isinstance(sub_def, bool):
                section_obj[sub_k] = any(w in raw_val.lower() for w in ("true", "si", "sí", "1", "yes")) if raw_val else bool(sub_def)
            elif isinstance(sub_def, (int, float)):
                num_m = re.search(r"[-+]?\d*\.?\d+", raw_val) if raw_val else None
                section_obj[sub_k] = float(num_m.group(0)) if num_m else float(sub_def)
            else:
                cleaned = _strip_value_wrappers(raw_val) if raw_val else "blank"
                opts = _extract_enum_options(sub_def)
                if opts:
                    cleaned, _ = _validate_against_enum(cleaned, opts, null_set)
                elif format_types:
                    cleaned, _ = _validate_against_custom_type(cleaned, sub_def, format_types, null_set)
                section_obj[sub_k] = cleaned

        if canonical_key in dimensions:
            # Avoid overwriting a previously populated section with an empty duplicate match
            existing_has_data = any(bool(v) and v != "blank" for v in dimensions[canonical_key].values())
            new_has_data = any(bool(v) and v != "blank" for v in section_obj.values())
            if existing_has_data and not new_has_data:
                continue
        dimensions[canonical_key] = section_obj

    # Fallback: fill still-"blank" scalar/enum fields from trailing summary blocks
    # (e.g. "**Sentiment Summary:**\n- **BRAND_AWARENESS:** Neutral (...)"
    #   or "### Sentiment Analysis\n- **BRAND_AWARENESS SENTIMENT:** Positive").
    # Never overwrites any value already extracted inside its section block.
    for canonical_key, sub_schema in output_schema.items():
        if not isinstance(sub_schema, dict) or canonical_key not in dimensions:
            continue
        sec = dimensions[canonical_key]
        hdr_aliases = [canonical_key]
        sec_map = field_mappings.get(canonical_key) if isinstance(field_mappings.get(canonical_key), dict) else None
        if sec_map and sec_map.get("section_header"):
            hdr_aliases.append(str(sec_map["section_header"]).strip())
        hdr_pat = "|".join(re.escape(h) for h in sorted(set(hdr_aliases), key=len, reverse=True))

        for sub_k, sub_def in sub_schema.items():
            if isinstance(sub_def, (list, bool, int, float, dict)):
                continue
            current_val = str(sec.get(sub_k) or "blank").strip().lower()
            if current_val not in ("", "blank"):
                continue

            full_path = f"{canonical_key}.{sub_k}"
            fmap = field_mappings.get(full_path) or field_mappings.get(sub_k) or {}
            if not isinstance(fmap, dict):
                fmap = {}
            target_label = str(fmap.get("label") or sub_k).strip()
            opts = _extract_enum_options(sub_def)

            # Pattern A: "- **HEADER <label>:** <value>"
            pat_with_label = (
                rf"(?im)^[ \t]*(?:[-*+•][ \t]+)?(?:\*\*|__|\*|`)?(?:{hdr_pat})[ \t]+{re.escape(target_label)}"
                rf"(?:\*\*|__|\*|`)?[ \t]*(?:{kv_union})[ \t]*(?:\*\*|__|\*|`)?[ \t]*([^\n\r]+)"
            )
            # Pattern B: "- **HEADER:** <value>" (only when inside a section mentioning target_label, e.g. "Sentiment Summary")
            pat_hdr_only = (
                rf"(?im)^[ \t]*[-*+•][ \t]+(?:\*\*|__|\*|`)?(?:{hdr_pat})"
                rf"(?:\*\*|__|\*|`)?[ \t]*(?:{kv_union})[ \t]*(?:\*\*|__|\*|`)?[ \t]*([^\n\r]+)"
            )

            cand_match = re.search(pat_with_label, text)
            if not cand_match:
                sum_hdr = re.search(
                    rf"(?im)^[ \t]*(?:#{{1,6}}[ \t]+|\*\*|\b)[^\n\r]*\b{re.escape(target_label)}\b[^\n\r]*(?:summary|analysis|resumen|an[aá]lisis|\*\*:?|:)[ \t]*$",
                    text,
                )
                if sum_hdr:
                    cand_match = re.search(pat_hdr_only, text[sum_hdr.end():])

            if not cand_match:
                continue

            raw_cand = _strip_value_wrappers(cand_match.group(1))
            # Strip trailing explanatory parenthetical e.g. "Neutral (Presence of both...)" -> "Neutral"
            raw_cand_base = re.sub(r"\s*\([^)]*\)\s*$", "", raw_cand).strip()
            cleaned = raw_cand_base or raw_cand
            if cleaned.lower() in null_set:
                continue
            if opts:
                norm_val, err = _validate_against_enum(cleaned, opts, null_set)
                if not err:
                    sec[sub_k] = norm_val
            elif format_types:
                norm_val, err = _validate_against_custom_type(cleaned, sub_def, format_types, null_set)
                if not err:
                    sec[sub_k] = norm_val
            else:
                sec[sub_k] = cleaned

    return {"format": "structured_blocks", "dimensions": dimensions}


def build_json_schema_from_output_schema(
    output_schema: Optional[Dict[str, Any]],
    computed_specs: Optional[List[Any]] = None,
) -> Optional[Dict[str, Any]]:
    """
    Converts an evaluation `output_schema` into a strict JSON Schema dict suitable for
    Ollama's `format` parameter (constrained decoding).
    Automatically excludes fields that are populated by `computed_specs` with
    `inject_into_output=True` so the LLM does not emit derived fields.
    """
    if not isinstance(output_schema, dict) or not output_schema:
        return None

    top_excluded: set = set()
    nested_excluded_all: set = set()
    nested_excluded_by_block: Dict[str, set] = {}

    for spec in computed_specs or []:
        if isinstance(spec, dict):
            inject = bool(spec.get("inject_into_output", False))
            name = str(spec.get("name") or "").strip()
            apply_nested = bool(spec.get("apply_to_nested", False))
            target_blocks = spec.get("target_blocks") or []
        else:
            inject = bool(getattr(spec, "inject_into_output", False))
            name = str(getattr(spec, "name", "") or "").strip()
            apply_nested = bool(getattr(spec, "apply_to_nested", False))
            target_blocks = getattr(spec, "target_blocks", None) or []

        if not inject or not name:
            continue
        name_low = name.lower()
        if apply_nested:
            blocks = [str(b).strip().lower() for b in target_blocks if str(b).strip()]
            if blocks:
                for b in blocks:
                    nested_excluded_by_block.setdefault(b, set()).add(name_low)
            else:
                nested_excluded_all.add(name_low)
        else:
            top_excluded.add(name_low)

    def _convert_node(node: Any, depth: int = 0, block_name: Optional[str] = None) -> Dict[str, Any]:
        if isinstance(node, dict):
            props: Dict[str, Any] = {}
            req: List[str] = []
            for k, v in node.items():
                k_low = str(k).strip().lower()
                if depth == 0 and k_low in top_excluded:
                    continue
                if depth > 0:
                    if k_low in nested_excluded_all:
                        continue
                    if block_name and k_low in nested_excluded_by_block.get(block_name, set()):
                        continue
                child_block = k_low if depth == 0 and isinstance(v, dict) else block_name
                props[k] = _convert_node(v, depth=depth + 1, block_name=child_block)
                req.append(k)
            return {
                "type": "object",
                "properties": props,
                "required": req,
                "additionalProperties": False,
            }
        if isinstance(node, list):
            item_schema: Dict[str, Any] = {"type": "string"}
            if node:
                first = node[0]
                if isinstance(first, dict):
                    item_schema = _convert_node(first, depth=depth + 1, block_name=block_name)
                elif isinstance(first, bool):
                    item_schema = {"type": "boolean"}
                elif isinstance(first, int):
                    item_schema = {"type": "integer"}
                elif isinstance(first, float):
                    item_schema = {"type": "number"}
            return {"type": "array", "items": item_schema}
        if isinstance(node, bool):
            return {"type": "boolean"}
        if isinstance(node, int):
            return {"type": "integer"}
        if isinstance(node, float):
            return {"type": "number"}
        opts = _extract_enum_options(node)
        if opts:
            return {"type": "string", "enum": opts}
        return {"type": "string"}

    schema_obj = _convert_node(output_schema, depth=0)
    if not schema_obj.get("properties"):
        return None
    return schema_obj


def _neutral_default_for_schema(schema_def: Any) -> Any:
    """Return a neutral, type-safe default value for any schema node without leaking schema descriptors."""
    if isinstance(schema_def, dict):
        return {k: _neutral_default_for_schema(v) for k, v in schema_def.items()}
    if isinstance(schema_def, list):
        return []
    if isinstance(schema_def, bool):
        return bool(schema_def)
    if isinstance(schema_def, (int, float)):
        return float(schema_def)
    return "blank"


def assemble_backend_json(
    text: str,
    output_schema: Optional[Dict[str, Any]] = None,
    row_context: Optional[Dict[str, Any]] = None,
    parsing_spec: Optional[Dict[str, Any]] = None,
) -> Tuple[Dict[str, Any], bool]:
    """
    Constructs the structured JSON object on the backend:
    Even if the LLM output is free text, messy, or makes syntax mistakes,
    the backend extracts the target values and generates a 100% valid dictionary conforming to output_schema.
    """
    if not output_schema:
        res, valid = extract_and_parse_response(text)
        return res or {}, valid

    # 1. First check if model emitted valid JSON or key-values
    parsed, _ = extract_and_parse_response(text)
    parsed = parsed or {}

    # 1b. Merge schema-driven structured blocks if detected
    schema_blocks = parse_schema_structured_blocks(text, output_schema, parsing_spec=parsing_spec)
    if schema_blocks.get("dimensions"):
        existing_dims = parsed.get("dimensions") if isinstance(parsed.get("dimensions"), dict) else {}
        parsed["dimensions"] = {**existing_dims, **schema_blocks["dimensions"]}

    constructed = {}
    text_clean = text.strip()

    pspec = parsing_spec or {}
    fmt_cfg = pspec.get("output_format_config") if isinstance(pspec.get("output_format_config"), dict) else {}
    list_cfg = fmt_cfg.get("list_parsing") if isinstance(fmt_cfg.get("list_parsing"), dict) else {}
    format_types = fmt_cfg.get("types") if isinstance(fmt_cfg.get("types"), dict) else {}
    list_sep = str(list_cfg.get("separator") or "||")
    null_tokens = pspec.get("null_tokens") if isinstance(pspec.get("null_tokens"), list) else (
        list_cfg.get("null_tokens") if isinstance(list_cfg.get("null_tokens"), list) else None
    )
    null_set = {str(t).strip().lower() for t in (null_tokens or [])} | DEFAULT_NULL_TOKENS

    for key, default_val in output_schema.items():
        # 1. Check if already present directly in parsed
        if key in parsed:
            constructed[key] = parsed[key]
            continue
        
        # 2. Check case-insensitive key in parsed
        found_in_parsed = False
        for pk, pv in parsed.items():
            if pk.lower() == key.lower():
                constructed[key] = pv
                found_in_parsed = True
                break
        if found_in_parsed:
            continue

        # 3. Check inside parsed["dimensions"] or parsed["ground_truth"]
        dim_candidates = {}
        if isinstance(parsed.get("dimensions"), dict):
            dim_candidates.update(parsed["dimensions"])
        if isinstance(parsed.get("ground_truth"), dict):
            dim_candidates.update(parsed["ground_truth"])
        
        dim_source = None
        for dk, dv in dim_candidates.items():
            if dk.lower() == key.lower():
                dim_source = dv
                break

        if dim_source is not None:
            if isinstance(default_val, dict):
                sub_dict = {}
                for sub_k, sub_def in default_val.items():
                    if sub_k in dim_source:
                        sub_dict[sub_k] = dim_source[sub_k]
                    elif sub_k.lower() in dim_source:
                        sub_dict[sub_k] = dim_source[sub_k.lower()]
                    elif sub_k == "markers_positive":
                        sub_dict[sub_k] = dim_source.get("markers_positive", [])
                    elif sub_k == "markers_negative":
                        sub_dict[sub_k] = dim_source.get("markers_negative", [])
                    elif sub_k == "markers_neutral":
                        sub_dict[sub_k] = dim_source.get("markers_neutral", [])
                    elif sub_k in ["sentiment", "polaridad", "polarity"]:
                        sub_dict[sub_k] = dim_source.get("sentiment") or dim_source.get("polarity") or "blank"
                    else:
                        sub_dict[sub_k] = _neutral_default_for_schema(sub_def)
                constructed[key] = sub_dict
                continue
            else:
                constructed[key] = dim_source
                continue

        # 4. Try regex search: "key": value or key: value or key = value
        pattern = rf"(?:[\"']?{re.escape(key)}[\"']?[ \t]*[:=][ \t]*)([^\n\r,}}]+)"
        match = re.search(pattern, text_clean, re.IGNORECASE)

        if isinstance(default_val, dict):
            constructed[key] = _neutral_default_for_schema(default_val)

        elif isinstance(default_val, bool):
            if match:
                val_lower = match.group(1).lower()
                constructed[key] = True if any(w in val_lower for w in ["true", "si", "sí", "1", "yes"]) else False
            else:
                constructed[key] = bool(default_val)

        elif isinstance(default_val, (int, float)):
            if match:
                try:
                    num_str = re.search(r"[-+]?\d*\.?\d+", match.group(1))
                    if num_str:
                        constructed[key] = float(num_str.group(0))
                        continue
                except (ValueError, TypeError):
                    pass
            constructed[key] = float(default_val)

        elif isinstance(default_val, list):
            list_pattern = rf"(?:[\"']?{re.escape(key)}[\"']?[ \t]*[:=][ \t]*)(\[[^\]]*\]|[^\n\r}}]+)"
            list_match = re.search(list_pattern, text_clean, re.IGNORECASE)
            if list_match:
                raw_list_val = list_match.group(1).strip()
                if raw_list_val.startswith("[") and raw_list_val.endswith("]"):
                    try:
                        parsed_list = json.loads(raw_list_val)
                        if isinstance(parsed_list, list):
                            constructed[key] = [
                                str(item).strip()
                                for item in parsed_list
                                if str(item).strip() and str(item).strip().lower() not in null_set
                            ]
                            continue
                    except Exception:
                        pass
                if list_sep and list_sep in raw_list_val:
                    constructed[key] = clean_marker_fragments(
                        raw_list_val, separator=list_sep, null_tokens=list(null_set)
                    )
                else:
                    val_str = raw_list_val.strip("[]\"' ")
                    constructed[key] = [
                        x.strip(" \"'")
                        for x in val_str.split(",")
                        if x.strip(" \"'") and x.strip(" \"'").lower() not in null_set
                    ]
            else:
                constructed[key] = []

        else:
            # String or generic
            if match:
                constructed[key] = match.group(1).strip(" \"',")
            else:
                constructed[key] = _neutral_default_for_schema(default_val)

    enum_errors = _validate_schema_enums(constructed, output_schema, null_set, format_types=format_types)
    if enum_errors:
        constructed["_validation_errors"] = enum_errors
        return constructed, False

    return constructed, True

_REASONING_SCHEMA_KEYS = {
    "think", "thinking", "reasoning", "reasoning_content",
    "thought", "thoughts", "chain_of_thought", "cot",
}


def _schema_expects_reasoning(schema: Any) -> bool:
    """Returns True if output_schema explicitly defines a reasoning/thinking field."""
    if isinstance(schema, dict):
        for k, v in schema.items():
            if str(k).strip().lower() in _REASONING_SCHEMA_KEYS:
                return True
            if _schema_expects_reasoning(v):
                return True
    elif isinstance(schema, list):
        return any(_schema_expects_reasoning(item) for item in schema)
    return False


def _strip_think_blocks(text: str) -> str:
    """Removes inline <think>...</think> (and unclosed trailing <think>) blocks before parsing."""
    if not text or "<think" not in text.lower():
        return text
    cleaned = re.sub(r"<think\b[^>]*>.*?</think\s*>", "", text, flags=re.IGNORECASE | re.DOTALL)
    # Only strip an unclosed <think> if nothing looks like valid JSON after it
    if "<think" in cleaned.lower():
        cleaned = re.sub(r"<think\b[^>]*>.*$", "", cleaned, flags=re.IGNORECASE | re.DOTALL)
    return cleaned.strip()


def extract_and_parse_response(
    text: str,
    output_schema: Optional[Dict[str, Any]] = None,
    parsing_spec: Optional[Dict[str, Any]] = None,
) -> Tuple[Optional[Dict[str, Any]], bool]:
    """
    Universal parser trying:
    1. Output Schema backend assembly (if schema provided, using optional parsing_spec)
    2. JSON format (Direct, Markdown ```json, or Braced {...})
    3. Numeric extraction (if output is a single number or result: X)
    4. Key-Value colon lines
    """
    if output_schema:
        text_for_parse = text if _schema_expects_reasoning(output_schema) else _strip_think_blocks(text)
        return assemble_backend_json(text_for_parse, output_schema, parsing_spec=parsing_spec)

    text_clean = text.strip()

    # 1. Try JSON first
    json_res, json_valid = extract_and_parse_json(text_clean)
    if json_valid:
        return json_res, True

    # 2. Try Numeric extraction (e.g. "resultado: 45.2", "45.2", "total = 120")
    num_match = re.search(r"(?:resultado|total|resultado_calculo|answer|result)?\s*[:=]?\s*([+-]?\d+(?:\.\d+)?)", text_clean, re.IGNORECASE)
    if num_match:
        try:
            val = float(num_match.group(1))
            return {"resultado_calculo": val, "raw_number": val}, True
        except ValueError:
            pass

    # 3. Try Key-Value parsing
    kv_pairs = {}
    for line in text_clean.split("\n"):
        if ":" in line:
            k, v = line.split(":", 1)
            k_clean = k.strip().lower().replace(" ", "_")
            if len(k_clean) > 0 and len(k_clean) < 50:
                kv_pairs[k_clean] = v.strip()
    if len(kv_pairs) >= 1:
        return kv_pairs, True

    return None, False


class BaseLLM(ABC):
    @property
    @abstractmethod
    def provider(self) -> str: pass

    @abstractmethod
    async def generate(
        self,
        model_name: str,
        prompt: str,
        system_prompt: Optional[str] = None,
        temperature: float = 0.2,
        max_tokens: int = 1000
    ) -> LLMResponse:
        pass
