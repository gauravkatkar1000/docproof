"""Shows an uploaded file in the browser.

Uploaded files are untrusted. None is ever sent as its own HTML, which could run
scripts on this site: text goes out as plain text, and DOCX is rebuilt with escaping.
"""
import io
import re
from html import escape
from urllib.parse import quote

from docx import Document
from docx.table import Table
from fastapi import Response

PAGE = """<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>{title}</title>
<style>:root{{color-scheme:light dark}}body{{font:16px/1.6 system-ui;max-width:46rem;margin:2rem auto;padding:0 1rem}}
table{{border-collapse:collapse}}td{{border:1px solid gray;padding:.3rem .6rem}}
.cited{{background:rgba(234,179,8,.22);box-shadow:-.6rem 0 0 rgba(234,179,8,.22),.6rem 0 0 rgba(234,179,8,.22)}}
p.text{{white-space:pre-wrap;margin:0}}#cited{{scroll-margin-top:1rem}}</style>
<p><a href="?download=1">Download the original</a> (this is a preview; layout may differ)</p>
{body}"""


class _Marker:
    """Marks the cited section: its heading and everything up to the next one."""

    def __init__(self, section: str):
        self.section, self.inside, self.found = section, False, False

    def heading(self, text: str) -> None:
        self.inside = bool(self.section) and text.strip() == self.section

    def attributes(self) -> str:
        if not self.inside:
            return ""
        first, self.found = not self.found, True
        return ' class="cited" id="cited"' if first else ' class="cited"'


def _docx_html(data: bytes, section: str = "") -> str:
    parts, mark = [], _Marker(section)
    for block in Document(io.BytesIO(data)).iter_inner_content():
        if isinstance(block, Table):
            rows = "".join(
                "<tr>" + "".join(f"<td>{escape(c.text)}</td>" for c in row.cells) + "</tr>"
                for row in block.rows
            )
            parts.append(f"<table{mark.attributes()}>{rows}</table>")
        elif block.text.strip():
            is_heading = block.style.name.startswith(("Heading", "Title"))
            if is_heading:
                mark.heading(block.text)
            tag = "h2" if is_heading else "p"
            parts.append(f"<{tag}{mark.attributes()}>{escape(block.text)}</{tag}>")
    return "".join(parts)


def _markdown_html(text: str, section: str) -> str:
    """The source as it is, escaped, with the cited section marked."""
    parts, mark = [], _Marker(section)
    for line in text.split("\n"):
        heading = re.match(r"#{1,6} +(.+)$", line)
        if heading:
            mark.heading(heading[1])
        parts.append(f'<p class="text"{mark.attributes()}>'.replace('class="text" class="cited"', 'class="text cited"')
                     + f"{escape(line) or '&nbsp;'}</p>")
    return "".join(parts)


def show_file(name: str, data: bytes, download: bool, section: str = "") -> Response:
    kind = name.lower().rsplit(".", 1)[-1]
    headers = {"X-Content-Type-Options": "nosniff"}
    disposition = "attachment" if download else "inline"
    if not download and (kind == "docx" or (kind == "md" and section)):
        headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'"
        body = _docx_html(data, section) if kind == "docx" else _markdown_html(data.decode("utf-8", "replace"), section)
        page = PAGE.format(title=escape(name), body=body)
        return Response(page, media_type="text/html; charset=utf-8", headers=headers)
    media = {
        "pdf": "application/pdf",
        "md": "text/plain; charset=utf-8",
        "txt": "text/plain; charset=utf-8",
    }.get(kind, "application/octet-stream")
    headers["Content-Disposition"] = f"{disposition}; filename*=UTF-8''{quote(name)}"
    return Response(data, media_type=media, headers=headers)
