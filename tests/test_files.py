"""Reading, splitting and showing uploaded files."""
import io
from pathlib import Path

import pytest
from docx import Document
from pypdf import PdfWriter

from app.ingest.chunking import split
from app.ingest.extract import Section, UnreadableFile, extract
from app.viewer import show_file

SAMPLES = Path(__file__).resolve().parent.parent / "sample-data"


def docx(*paragraphs, heading=None, table=None) -> bytes:
    document = Document()
    if heading:
        document.add_heading(heading, level=1)
    for text in paragraphs:
        document.add_paragraph(text)
    if table:
        grid = document.add_table(rows=len(table), cols=len(table[0]))
        for r, row in enumerate(table):
            for c, value in enumerate(row):
                grid.cell(r, c).text = value
    out = io.BytesIO()
    document.save(out)
    return out.getvalue()


def blank_pdf() -> bytes:
    writer, out = PdfWriter(), io.BytesIO()
    writer.add_blank_page(width=200, height=200)
    writer.write(out)
    return out.getvalue()


def test_short_paragraphs_share_a_chunk():
    assert split([Section("A", "one\n\ntwo")]) == [("A", "one\n\ntwo")]


def test_a_chunk_never_crosses_a_section():
    assert [label for label, _ in split([Section("A", "one"), Section("B", "two")])] == ["A", "B"]


def test_neighbouring_chunks_overlap():
    chunks = split([Section("", "a" * 60 + "\n\n" + "b" * 60)], size=100, overlap=10)
    assert chunks[0][1] == "a" * 60
    assert chunks[1][1].startswith("a" * 10 + "\n\n")


def test_a_very_long_paragraph_is_cut_without_losing_text():
    text = "".join(str(n % 10) for n in range(2500))
    pieces = [content for _, content in split([Section("", text)], size=1000, overlap=100)]
    assert all(len(p) <= 1000 for p in pieces)
    assert pieces[0] + "".join(p[100:] for p in pieces[1:]) == text


def test_empty_sections_give_no_chunks():
    assert split([Section("A", "  \n\n  ")]) == []


def test_word_headings_and_tables_are_read():
    sections = extract("a.docx", docx("Rules.", heading="Leave", table=[["Type", "Days"], ["Sick", "5"]]))
    assert sections[0].label == "Leave"
    assert "Type | Days" in sections[0].text and "Sick | 5" in sections[0].text


def test_pdf_sources_are_labelled_by_page():
    assert extract("expenses.pdf", (SAMPLES / "expenses.pdf").read_bytes())[0].label == "Page 1"


@pytest.mark.parametrize(
    "name, data, message",
    [
        ("a.exe", b"x", "Use a PDF"),
        ("a.pdf", b"not a pdf", "couldn't be read"),
        ("a.docx", b"not a docx", "couldn't be read"),
        ("a.txt", b"\xff\xfe\xfa", "couldn't be read"),
        ("a.txt", b"   \n ", "No text found"),
        ("scan.pdf", blank_pdf(), "No text found"),
    ],
)
def test_unreadable_files_say_why(name, data, message):
    with pytest.raises(UnreadableFile, match=message):
        extract(name, data)


def test_word_preview_escapes_html():
    page = show_file("<b>.docx", docx("<script>alert(1)</script>", table=[["<img src=x>"]]), download=False)
    body = page.body.decode()
    assert "<script>" not in body and "<img" not in body and "<b>.docx" not in body
    assert "&lt;script&gt;" in body
    assert page.headers["content-security-policy"].startswith("default-src 'none'")


@pytest.mark.parametrize(
    "name, media",
    [("a.pdf", "application/pdf"), ("a.md", "text/plain"), ("a.txt", "text/plain"), ("a.html", "application/octet-stream")],
)
def test_uploads_are_never_served_as_html(name, media):
    response = show_file(name, b"<script>1</script>", download=False)
    assert response.headers["content-type"].startswith(media)
    assert response.headers["x-content-type-options"] == "nosniff"


def test_download_keeps_unusual_file_names_safe():
    header = show_file('pol"icy é.docx', docx("x"), download=True).headers["content-disposition"]
    assert header == "attachment; filename*=UTF-8''pol%22icy%20%C3%A9.docx"


def test_the_cited_section_is_marked_up_to_the_next_heading():
    file = io.BytesIO()
    document = Document()
    for text, heading in (("Leave", True), ("five days", False), ("Pay", True), ("monthly", False)):
        document.add_heading(text) if heading else document.add_paragraph(text)
    document.save(file)
    page = show_file("p.docx", file.getvalue(), download=False, section="Leave").body.decode()
    assert '<h2 class="cited" id="cited">Leave</h2><p class="cited">five days</p><h2>Pay</h2><p>monthly</p>' in page


def test_markdown_is_escaped_when_a_section_is_marked():
    page = show_file("p.md", b"# Leave\n<script>x</script>", download=False, section="Leave")
    assert "default-src 'none'" in page.headers["content-security-policy"]
    body = page.body.decode()
    assert "&lt;script&gt;" in body and "<script>" not in body and 'class="text cited" id="cited"' in body
