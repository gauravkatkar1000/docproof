"""Shows an uploaded file in the browser.

Uploaded files are untrusted. None is ever sent as its own HTML, which could run
scripts on this site: text goes out as plain text, and DOCX is rebuilt with escaping.
"""
import io
from html import escape
from urllib.parse import quote

from docx import Document
from docx.table import Table
from fastapi import Response

PAGE = """<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>{title}</title>
<style>:root{{color-scheme:light dark}}body{{font:16px/1.6 system-ui;max-width:46rem;margin:2rem auto;padding:0 1rem}}
table{{border-collapse:collapse}}td{{border:1px solid gray;padding:.3rem .6rem}}</style>
<p><a href="?download=1">Download the original</a> (this is a preview; layout may differ)</p>
{body}"""


def _docx_html(data: bytes) -> str:
    parts = []
    for block in Document(io.BytesIO(data)).iter_inner_content():
        if isinstance(block, Table):
            rows = "".join(
                "<tr>" + "".join(f"<td>{escape(c.text)}</td>" for c in row.cells) + "</tr>"
                for row in block.rows
            )
            parts.append(f"<table>{rows}</table>")
        elif block.text.strip():
            tag = "h2" if block.style.name.startswith(("Heading", "Title")) else "p"
            parts.append(f"<{tag}>{escape(block.text)}</{tag}>")
    return "".join(parts)


def show_file(name: str, data: bytes, download: bool) -> Response:
    kind = name.lower().rsplit(".", 1)[-1]
    headers = {"X-Content-Type-Options": "nosniff"}
    disposition = "attachment" if download else "inline"
    if kind == "docx" and not download:
        headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'"
        page = PAGE.format(title=escape(name), body=_docx_html(data))
        return Response(page, media_type="text/html; charset=utf-8", headers=headers)
    media = {
        "pdf": "application/pdf",
        "md": "text/plain; charset=utf-8",
        "txt": "text/plain; charset=utf-8",
    }.get(kind, "application/octet-stream")
    headers["Content-Disposition"] = f"{disposition}; filename*=UTF-8''{quote(name)}"
    return Response(data, media_type=media, headers=headers)
