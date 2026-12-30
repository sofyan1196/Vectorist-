"""Validasi keamanan & kebersihan vektor untuk output SVG dari StarVector 1B."""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from typing import List, Set

try:
    import defusedxml.ElementTree as SafeET  # type: ignore
except Exception:
    SafeET = None  # type: ignore[assignment]


MAX_SVG_BYTES = 2 * 1024 * 1024  # 2 MB
MAX_PATH_ELEMENTS = 12_000

VECTOR_PRIMITIVE_TAGS: Set[str] = {
    "path",
    "polygon",
    "rect",
    "circle",
    "ellipse",
    "polyline",
    "line",
}

FORBIDDEN_TAGS: Set[str] = {
    "script",
    "foreignobject",
    "iframe",
    "object",
    "embed",
    "audio",
    "video",
    "canvas",
    "applet",
    "meta",
    "link",
}

UNSUPPORTED_EDITOR_TAGS: Set[str] = {
    "lineargradient",
    "radialgradient",
    "filter",
    "clippath",
    "mask",
    "pattern",
    "text",
    "tspan",
    "use",
    "symbol",
    "marker",
    "style",
    "animate",
    "animatetransform",
}

EXTERNAL_URL_RE = re.compile(
    r"(https?://|//|ftp://|javascript:|vbscript:|data:text/html)",
    re.IGNORECASE,
)
EMBEDDED_RASTER_RE = re.compile(
    r"data:image/(png|jpe?g|gif|webp|bmp|tiff|ico)",
    re.IGNORECASE,
)
DOCTYPE_OR_ENTITY_RE = re.compile(r"<!\s*(DOCTYPE|ENTITY)\b", re.IGNORECASE)
SVG_BLOCK_RE = re.compile(r"<svg\b[\s\S]*?</svg>", re.IGNORECASE)
PATH_TOKEN_RE = re.compile(
    r"[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?"
)
VALID_PATH_CMDS = set("MLHVCSQTAZmlhvcsqtaz")
SVG_NS = "http://www.w3.org/2000/svg"
XLINK_NS = "http://www.w3.org/1999/xlink"

ET.register_namespace("", SVG_NS)
ET.register_namespace("xlink", XLINK_NS)


class SvgSecurityError(ValueError):
    """Raised when an SVG fails security, XML integrity, or pure-vector checks."""


@dataclass
class SvgValidationResult:
    svg: str
    primitive_count: int
    has_embedded_raster: bool = False
    unsupported_elements: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)


SVG_OPEN_RE = re.compile(r"<svg\b", re.IGNORECASE)
TAG_SCAN_RE = re.compile(r"<(/?)([a-zA-Z_:][\w:.-]*)\b[^>]*?(/?)>", re.DOTALL)


def _salvage_truncated_svg(text: str) -> str | None:
    """Attempts to close a truncated <svg ...> stream by removing any incomplete tail tag and closing open containers."""
    start_match = SVG_OPEN_RE.search(text)
    if not start_match:
        return None
    fragment = text[start_match.start():]
    last_open = fragment.rfind("<")
    last_close = fragment.rfind(">")
    if last_open > last_close:
        fragment = fragment[:last_open]
    last_gt = fragment.rfind(">")
    if last_gt == -1:
        return None
    fragment = fragment[: last_gt + 1].strip()
    if not fragment:
        return None

    stack: List[str] = []
    for m in TAG_SCAN_RE.finditer(fragment):
        is_closing = m.group(1) == "/"
        tag_name = m.group(2)
        is_self_closing = m.group(3) == "/"
        if is_self_closing:
            continue
        if is_closing:
            for idx in range(len(stack) - 1, -1, -1):
                if stack[idx].lower() == tag_name.lower():
                    del stack[idx:]
                    break
        else:
            stack.append(tag_name)

    if not stack:
        return fragment
    closing_tags = "".join(f"</{tag}>" for tag in reversed(stack))
    return f"{fragment}{closing_tags}"


def _extract_svg_with_meta(raw_output: str) -> tuple[str, bool]:
    """Extracts <svg>...</svg>, optionally salvaging a truncated <svg stream."""
    if not isinstance(raw_output, str) or not raw_output.strip():
        raise SvgSecurityError("Output model kosong dan tidak menghasilkan markup SVG.")

    text = raw_output.strip()
    match = SVG_BLOCK_RE.search(text)
    if match:
        return match.group(0).strip(), False

    salvaged = _salvage_truncated_svg(text)
    if salvaged:
        return salvaged, True

    raise SvgSecurityError("Output model tidak mengandung elemen <svg> yang valid.")


def extract_svg_fragment(raw_output: str) -> str:
    """Extracts the first <svg>...</svg> block from raw LLM/StarVector output."""
    fragment, _ = _extract_svg_with_meta(raw_output)
    return fragment


def _local_name(tag: str) -> str:
    if "}" in tag:
        return tag.split("}", 1)[1].lower()
    return tag.lower()


def _validate_path_d(d_value: str) -> None:
    d_clean = d_value.strip()
    if not d_clean:
        raise SvgSecurityError("Elemen <path> memiliki atribut d kosong.")
    if re.search(r"\b(nan|infinity)\b", d_clean, re.IGNORECASE):
        raise SvgSecurityError("Atribut d pada <path> mengandung angka tidak valid (NaN/Infinity).")

    tokens = PATH_TOKEN_RE.findall(d_clean)
    if not tokens:
        raise SvgSecurityError("Atribut d pada <path> tidak dapat diparsing.")

    # Verify leftover non-whitespace/non-comma characters are absent
    stripped_check = PATH_TOKEN_RE.sub("", d_clean)
    leftover = re.sub(r"[\s,]+", "", stripped_check)
    if leftover:
        raise SvgSecurityError(
            f"Atribut d pada <path> mengandung karakter tidak valid: '{leftover[:24]}'."
        )

    first_cmd = tokens[0]
    if first_cmd not in ("M", "m"):
        raise SvgSecurityError("Atribut d pada <path> harus diawali perintah M atau m.")

    for tok in tokens:
        if len(tok) == 1 and tok.isalpha() and tok not in VALID_PATH_CMDS:
            raise SvgSecurityError(f"Perintah SVG path tidak dikenal: '{tok}'.")


def validate_and_sanitize_svg(
    raw_svg: str,
    *,
    pure_vector: bool = True,
    max_bytes: int = MAX_SVG_BYTES,
) -> SvgValidationResult:
    """Validates and normalizes generated SVG markup.

    Rejects scripts, inline event handlers, external URLs, foreignObject, malformed XML,
    oversized outputs, invalid path data, and (in pure_vector mode) embedded raster images.
    Preserves geometric, fill/stroke paint, and transform attributes needed for editing.
    """
    svg_candidate, was_truncated = _extract_svg_with_meta(raw_svg)
    raw_bytes = svg_candidate.encode("utf-8", errors="replace")
    if len(raw_bytes) > max_bytes:
        raise SvgSecurityError(
            f"Ukuran SVG ({len(raw_bytes)} byte) melebihi batas maksimal ({max_bytes} byte)."
        )

    if DOCTYPE_OR_ENTITY_RE.search(svg_candidate):
        raise SvgSecurityError("Deklarasi DOCTYPE/ENTITY pada SVG diblokir demi keamanan XML.")

    try:
        parser = SafeET if SafeET is not None else ET
        root = parser.fromstring(svg_candidate)
    except Exception as exc:
        raise SvgSecurityError(f"Struktur XML SVG rusak atau tidak valid: {exc}") from exc

    if _local_name(root.tag) != "svg":
        raise SvgSecurityError("Elemen root harus berupa <svg>.")

    primitive_count = 0
    unsupported: List[str] = []
    unsupported_seen: Set[str] = set()
    warnings: List[str] = []
    has_embedded_raster = False

    for elem in root.iter():
        tag = _local_name(elem.tag)

        if tag in FORBIDDEN_TAGS:
            raise SvgSecurityError(f"Elemen berbahaya <{tag}> diblokir dari SVG.")

        if tag == "image":
            has_embedded_raster = True
            if pure_vector:
                raise SvgSecurityError(
                    "Mode pure vector menolak elemen raster <image> di dalam SVG."
                )

        if tag in VECTOR_PRIMITIVE_TAGS:
            primitive_count += 1
            if tag == "path":
                _validate_path_d(elem.attrib.get("d", ""))
                if primitive_count > MAX_PATH_ELEMENTS:
                    raise SvgSecurityError("Jumlah elemen vektor melebihi batas aman.")

        if tag in UNSUPPORTED_EDITOR_TAGS and tag not in unsupported_seen:
            unsupported_seen.add(tag)
            unsupported.append(tag)

        # Inspect attributes on every element
        for attr_name, attr_val in list(elem.attrib.items()):
            attr_local = _local_name(attr_name)
            val_str = str(attr_val or "")

            if attr_local.startswith("on"):
                raise SvgSecurityError(
                    f"Event handler inline '{attr_local}' diblokir demi keamanan."
                )

            if EXTERNAL_URL_RE.search(val_str):
                # Allow benign xmlns URIs on standard namespace attributes only
                is_safe_xmlns = attr_local == "xmlns" or attr_name.startswith("xmlns:")
                if not is_safe_xmlns:
                    raise SvgSecurityError(
                        f"URL eksternal atau skrip berbahaya pada atribut '{attr_local}' diblokir."
                    )

            if EMBEDDED_RASTER_RE.search(val_str):
                has_embedded_raster = True
                if pure_vector:
                    raise SvgSecurityError(
                        "Mode pure vector menolak gambar raster PNG/JPG yang disematkan (data:image/*)."
                    )

        # Check element text content (e.g., <style> with @import url(https://...))
        if elem.text and EXTERNAL_URL_RE.search(elem.text):
            raise SvgSecurityError("Konten teks SVG mengandung URL eksternal yang diblokir.")

    if pure_vector and primitive_count == 0:
        raise SvgSecurityError(
            "SVG tidak memiliki objek vektor (<path>, <polygon>, <rect>, <circle>, dll.)."
        )

    # Ensure root xmlns & sane viewBox/dimensions exist without stripping shapes
    if root.tag == "svg":
        root.tag = f"{{{SVG_NS}}}svg"
    if not root.attrib.get("viewBox"):
        w = root.attrib.get("width", "512")
        h = root.attrib.get("height", "512")
        w_num = re.sub(r"[^0-9.]", "", w) or "512"
        h_num = re.sub(r"[^0-9.]", "", h) or "512"
        root.set("viewBox", f"0 0 {w_num} {h_num}")
        warnings.append("Menambahkan viewBox default karena model tidak menyertakan viewBox.")

    if was_truncated:
        warnings.append(
            "Output StarVector terpotong pada batas Max Tokens dan ditutup otomatis. "
            "Naikkan Max Tokens atau sederhanakan gambar jika ada bentuk yang belum lengkap."
        )

    if unsupported:
        warnings.append(
            "Beberapa elemen SVG belum didukung penuh oleh editor layer: "
            + ", ".join(f"<{t}>" for t in unsupported)
        )

    # Pastikan serialisasi selalu memakai default namespace <svg xmlns="..."> tanpa prefix svg:
    ET.register_namespace("", SVG_NS)
    ET.register_namespace("xlink", XLINK_NS)
    normalized_svg = ET.tostring(root, encoding="unicode")
    normalized_svg = re.sub(r"<(/?)svg:", r"<\1", normalized_svg)
    normalized_svg = re.sub(
        r'\bxmlns:svg="http://www\.w3\.org/2000/svg"',
        f'xmlns="{SVG_NS}"',
        normalized_svg,
    )
    first_tag_end = normalized_svg.find(">")
    if first_tag_end != -1 and 'xmlns="' not in normalized_svg[:first_tag_end]:
        normalized_svg = normalized_svg.replace("<svg", f'<svg xmlns="{SVG_NS}"', 1)

    norm_bytes = normalized_svg.encode("utf-8")
    if len(norm_bytes) > max_bytes:
        raise SvgSecurityError(
            f"Ukuran SVG ternormalisasi ({len(norm_bytes)} byte) melebihi batas maksimal."
        )

    return SvgValidationResult(
        svg=normalized_svg,
        primitive_count=primitive_count,
        has_embedded_raster=has_embedded_raster,
        unsupported_elements=unsupported,
        warnings=warnings,
    )
