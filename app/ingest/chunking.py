"""Splits sections into pieces small enough to search, keeping paragraphs together."""
from app.ingest.extract import Section

SIZE = 1200  # characters, roughly 300 tokens
OVERLAP = 150  # repeated between neighbours, so a fact on a boundary isn't lost


def split(sections: list[Section], size: int = SIZE, overlap: int = OVERLAP) -> list[tuple[str, str]]:
    """Returns (heading, content) pairs. A chunk never crosses a section."""
    chunks = []
    for section in sections:
        current = ""
        for paragraph in (p.strip() for p in section.text.split("\n\n")):
            if not paragraph:
                continue
            if current and len(current) + len(paragraph) + 2 > size:
                chunks.append((section.label, current))
                current = current[-overlap:] if overlap else ""
            current = f"{current}\n\n{paragraph}" if current else paragraph
            while len(current) > size:  # one paragraph longer than a chunk
                chunks.append((section.label, current[:size]))
                current = current[size - overlap:]
        if current:
            chunks.append((section.label, current))
    return chunks
