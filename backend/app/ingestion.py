"""Extraccion de texto, division en fragmentos (por articulo cuando es una ley)
e indexacion con embeddings en PostgreSQL."""
from __future__ import annotations

import io
import logging
import re
from pathlib import Path

import httpx

from .audit import log_event
from .db import fetch_one, tx, vector_literal
from .embeddings import embed_texts

log = logging.getLogger(__name__)

ALLOWED_EXT = {".pdf", ".docx", ".txt", ".md", ".xlsx"}


# ----------------------------------------------------------------------------
# Extraccion
# ----------------------------------------------------------------------------
def extract_text(data: bytes, filename: str) -> str:
    ext = Path(filename).suffix.lower()
    if ext == ".pdf":
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(data))
        return "\n".join((page.extract_text() or "") for page in reader.pages)
    if ext == ".docx":
        import docx

        d = docx.Document(io.BytesIO(data))
        parts = [p.text for p in d.paragraphs]
        for table in d.tables:
            for row in table.rows:
                parts.append(" | ".join(c.text for c in row.cells))
        return "\n".join(parts)
    if ext == ".xlsx":
        from openpyxl import load_workbook

        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        out = []
        for ws in wb.worksheets:
            out.append(f"## Hoja: {ws.title}")
            for row in ws.iter_rows(values_only=True):
                vals = [str(v) for v in row if v is not None]
                if vals:
                    out.append(" | ".join(vals))
        return "\n".join(out)
    if ext in (".txt", ".md"):
        for enc in ("utf-8", "latin-1"):
            try:
                return data.decode(enc)
            except UnicodeDecodeError:
                continue
    raise ValueError(f"Formato no soportado: {ext}")


def fetch_url_text(url: str) -> tuple[str, str]:
    """Descarga una pagina (ej. InfoLEG) y devuelve (titulo, texto)."""
    from bs4 import BeautifulSoup

    with httpx.Client(timeout=40, follow_redirects=True, headers={"User-Agent": "JurisIA/1.0"}) as client:
        resp = client.get(url)
        resp.raise_for_status()
    ctype = resp.headers.get("content-type", "")
    if "pdf" in ctype or url.lower().endswith(".pdf"):
        return url.rsplit("/", 1)[-1], extract_text(resp.content, "x.pdf")
    # bytes crudos: BeautifulSoup detecta la codificacion (InfoLEG usa windows-1252)
    soup = BeautifulSoup(resp.content, "html.parser")
    for tag in soup(["script", "style", "nav", "header", "footer", "noscript"]):
        tag.decompose()
    title = (soup.title.get_text() or "").strip() if soup.title else ""
    text = soup.get_text("\n")
    if not title or "infoleg" in title.lower():
        # primera linea con "Ley"/"Decreto" como nombre legible
        for line in (l.strip() for l in text.splitlines()):
            if re.match(r"(?i)^(ley|decreto|resoluci[oó]n|c[oó]digo)\b", line) and len(line) < 150:
                title = line
                break
    return title or url, text


# ----------------------------------------------------------------------------
# Fragmentacion
# ----------------------------------------------------------------------------
ARTICLE_RE = re.compile(
    r"(?im)^[ \t]*(?:ART[IÍ]CULO|ART\.)[ \t]*(\d+(?:[ \t]*(?:°|º|o\.)?)?(?:[ \t]*(?:bis|ter|quater))?)(?!\w)"
)
MAX_CHARS = 1400
OVERLAP = 200


def _clean(text: str) -> str:
    text = text.replace("\x00", " ").replace("\r", "\n").replace("\xa0", " ")
    text = re.sub(r"(\w)-[ \t]*\n[ \t]*(\w)", r"\1\2", text)  # palabras cortadas por guion (PDF)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _split_long(text: str) -> list[str]:
    if len(text) <= MAX_CHARS:
        return [text]
    parts, start = [], 0
    while start < len(text):
        end = min(len(text), start + MAX_CHARS)
        if end < len(text):
            cut = text.rfind("\n", start + MAX_CHARS // 2, end)
            if cut == -1:
                cut = text.rfind(". ", start + MAX_CHARS // 2, end)
            if cut != -1:
                end = cut + 1
        parts.append(text[start:end].strip())
        if end >= len(text):
            break
        start = max(end - OVERLAP, start + 1)
    return [p for p in parts if p]


def chunk_text(text: str) -> list[tuple[str | None, str]]:
    """Devuelve [(articulo, contenido)]. Si detecta articulos, corta por articulo."""
    text = _clean(text)
    if not text:
        return []
    matches = list(ARTICLE_RE.finditer(text))
    chunks: list[tuple[str | None, str]] = []
    if len(matches) >= 3:
        preamble = text[: matches[0].start()].strip()
        if preamble:
            chunks += [(None, p) for p in _split_long(preamble)]
        for i, m in enumerate(matches):
            end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
            body = text[m.start() : end].strip()
            num = re.sub(r"(°|º|o\.)", " ", m.group(1))
            num = re.sub(r"\s+", " ", num).strip().rstrip(".")
            art = f"Art. {num}"
            chunks += [(art, p) for p in _split_long(body)]
    else:
        paragraphs = re.split(r"\n\s*\n", text)
        buf = ""
        for para in paragraphs:
            if len(buf) + len(para) + 2 <= MAX_CHARS:
                buf = f"{buf}\n\n{para}" if buf else para
            else:
                if buf:
                    chunks.append((None, buf))
                if len(para) > MAX_CHARS:
                    chunks += [(None, p) for p in _split_long(para)]
                    buf = ""
                else:
                    buf = para
        if buf:
            chunks.append((None, buf))
    return [(a, c) for a, c in chunks if len(c.strip()) > (8 if a else 20)]


# ----------------------------------------------------------------------------
# Procesamiento en segundo plano
# ----------------------------------------------------------------------------
def read_original(document_id: str, storage_path: str | None) -> bytes:
    """Archivo original: del disco si sigue ahi (Docker) o de la base (Vercel)."""
    if storage_path and Path(storage_path).is_file():
        return Path(storage_path).read_bytes()
    row = fetch_one("SELECT content FROM document_files WHERE document_id = %s", (document_id,))
    if not row:
        raise FileNotFoundError("El archivo original ya no está disponible. Vuelva a cargarlo.")
    return bytes(row["content"])


def process_document(document_id: str, actor: str) -> None:
    doc = fetch_one(
        "SELECT id, case_id, name, source_type, url, storage_path FROM documents WHERE id = %s",
        (document_id,),
    )
    if not doc:
        return
    try:
        if doc["source_type"] == "enlace":
            title, text = fetch_url_text(doc["url"])
            with tx() as conn:
                conn.execute(
                    "UPDATE documents SET name = %s WHERE id = %s AND name = url",
                    (title[:300], document_id),
                )
        else:
            data = read_original(document_id, doc["storage_path"])
            text = extract_text(data, doc["name"])

        pieces = chunk_text(text)
        if not pieces:
            raise ValueError("No se pudo extraer texto (¿PDF escaneado sin OCR?)")

        header = doc["name"]
        vectors = embed_texts([f"{header} {a or ''}\n{c}" for a, c in pieces])

        with tx() as conn:
            conn.execute("UPDATE chunks SET active = false WHERE document_id = %s AND active", (document_id,))
            with conn.cursor() as cur:
                cur.executemany(
                    """
                    INSERT INTO chunks (document_id, ord, article, content, embedding)
                    VALUES (%s, %s, %s, %s, %s::vector)
                    """,
                    [
                        (document_id, i, art, content, vector_literal(vec))
                        for i, ((art, content), vec) in enumerate(zip(pieces, vectors))
                    ],
                )
            conn.execute(
                """
                UPDATE documents
                SET status = 'listo', error = NULL, n_chunks = %s, processed_at = now(),
                    selected = (scope = 'case')
                WHERE id = %s
                """,
                (len(pieces), document_id),
            )
            log_event(
                conn,
                action="procesado",
                entity="document",
                entity_id=document_id,
                case_id=doc["case_id"],
                actor="sistema",
                payload={"nombre": doc["name"], "fragmentos": len(pieces), "solicitado_por": actor},
            )
    except Exception as exc:  # noqa: BLE001
        log.exception("Error procesando documento %s", document_id)
        with tx() as conn:
            conn.execute(
                "UPDATE documents SET status = 'error', error = %s, processed_at = now() WHERE id = %s",
                (str(exc)[:500], document_id),
            )
            log_event(
                conn,
                action="error_procesamiento",
                entity="document",
                entity_id=document_id,
                case_id=doc["case_id"],
                actor="sistema",
                payload={"nombre": doc["name"], "error": str(exc)[:500]},
            )
