"""Turns an uploaded file into labelled sections of plain text."""
import io
import re
from dataclasses import dataclass

from docx import Document
from docx.table import Table
from pypdf import PdfReader

SUPPORTED = (".pdf", ".docx", ".md", ".txt")


@dataclass
class Section:
    label: str  # a heading or page number, shown with the source
    text: str


class UnreadableFile(ValueError):
    """The message is safe to show to the user."""


def extract(filename: str, data: bytes) -> list[Section]:
    name = filename.lower()
    if not name.endswith(SUPPORTED):
        raise UnreadableFile("Use a PDF, DOCX, Markdown or text file.")
    try:
        if name.endswith(".pdf"):
            sections = _pdf(data)
        elif name.endswith(".docx"):
            sections = _docx(data)
        else:
            sections = _text(data.decode("utf-8"), headings=name.endswith(".md"))
    except Exception as error:  # parsing libraries raise many types on bad files
        raise UnreadableFile("This file couldn't be read. It may be damaged or protected.") from error

    sections = [s for s in sections if s.text.strip()]
    if not sections:
        raise UnreadableFile("No text found. Scanned PDFs need OCR, which isn't supported yet.")
    return sections


def _pdf(data: bytes) -> list[Section]:
    reader = PdfReader(io.BytesIO(data))
    return [Section(f"Page {n}", page.extract_text() or "") for n, page in enumerate(reader.pages, 1)]


def _docx(data: bytes) -> list[Section]:
    sections, label, parts = [], "", []
    # Walk paragraphs and tables in order: HR files keep a lot in tables
    for block in Document(io.BytesIO(data)).iter_inner_content():
        if isinstance(block, Table):
            parts += [" | ".join(cell.text.strip() for cell in row.cells) for row in block.rows]
        elif block.style.name.startswith(("Heading", "Title")) and block.text.strip():
            sections.append(Section(label, "\n\n".join(parts)))
            label, parts = block.text.strip(), []
        elif block.text.strip():
            parts.append(block.text.strip())
    sections.append(Section(label, "\n\n".join(parts)))
    return sections


def _text(text: str, headings: bool) -> list[Section]:
    if not headings:
        return [Section("", text)]
    sections, label, lines, fence = [], "", [], None
    for line in text.split("\n"):
        marker = re.match(r"\s*(```|~~~)", line)
        if marker:
            fence = marker[1] if fence is None else None if marker[1] == fence else fence
        heading = None if fence or marker else re.match(r"#{1,6} +(.+)$", line)
        if heading:
            sections.append(Section(label, "\n".join(lines)))
            label, lines = heading[1].strip(), []
        else:
            lines.append(line)
    return sections + [Section(label, "\n".join(lines))]
