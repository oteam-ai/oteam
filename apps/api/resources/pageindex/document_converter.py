from __future__ import annotations

import codecs
import os
import re
import shutil
import tempfile
import zipfile
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape

MAX_INPUT_BYTES = 50 * 1024 * 1024
MAX_TEXT_CHARS = 8_000_000
MAX_DOCX_UNCOMPRESSED_BYTES = 128 * 1024 * 1024
MAX_DOC_STREAM_BYTES = 128 * 1024 * 1024

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
W = f"{{{W_NS}}}"

ANSI_CODEPAGES = {
    0x0404: "cp950",
    0x0407: "cp1252",
    0x0409: "cp1252",
    0x0411: "cp932",
    0x0412: "cp949",
    0x0419: "cp1251",
    0x0804: "cp936",
}


class DocumentConversionError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _u16(data: bytes, offset: int) -> int:
    return int.from_bytes(data[offset : offset + 2], "little")


def _u32(data: bytes, offset: int) -> int:
    return int.from_bytes(data[offset : offset + 4], "little")


def _clean_text(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = text.replace("\x07", "\t").replace("\x0b", "\n").replace("\x0c", "\n")
    text = "".join(
        char for char in text if char in "\n\t" or ord(char) >= 0x20 and ord(char) != 0x7F
    )
    text = re.sub(r"\n{4,}", "\n\n\n", text)
    if len(text) > MAX_TEXT_CHARS:
        raise DocumentConversionError(
            "CONVERSION_LIMIT",
            f"Extracted text exceeds the {MAX_TEXT_CHARS} character limit",
        )
    if not text.strip():
        raise DocumentConversionError("CONVERSION_EMPTY", "The document contains no extractable text")
    return text.strip("\n")


def _validate_decoded_text(text: str) -> str:
    sample = text[:200_000]
    controls = sum(
        1 for char in sample if ord(char) < 0x20 and char not in "\n\r\t\f"
    )
    if "\x00" in sample or controls / max(1, len(sample)) > 0.02:
        raise DocumentConversionError(
            "CONVERSION_BINARY",
            "The file appears to be binary rather than text",
        )
    return text


def _decode_text(data: bytes) -> str:
    if data.startswith((codecs.BOM_UTF32_LE, codecs.BOM_UTF32_BE)):
        text = data.decode("utf-32")
    elif data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        text = data.decode("utf-16")
    elif data.startswith(codecs.BOM_UTF8):
        text = data.decode("utf-8-sig")
    else:
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            from charset_normalizer import from_bytes

            matches = list(
                from_bytes(
                    data,
                    cp_isolation=["gb18030", "big5", "cp1252", "shift_jis", "euc_jp", "euc_kr"],
                )
            )
            if not matches:
                raise DocumentConversionError(
                    "CONVERSION_ENCODING",
                    "Unable to detect the text encoding",
                )
            def decoding_score(match: Any) -> tuple[int, float]:
                candidate = str(match)
                counts = [
                    len(re.findall(r"[\uac00-\ud7af]", candidate)),
                    len(re.findall(r"[\u3040-\u30ff\uff66-\uff9f]", candidate)),
                    len(re.findall(r"[\u4e00-\u9fff]", candidate)),
                ]
                primary = max(counts)
                score = primary - 2 * (sum(counts) - primary)
                if counts[0] == primary and counts[2] == 0:
                    priority = 3
                elif counts[2] == primary:
                    priority = 2
                elif counts[1] == primary:
                    priority = 1
                else:
                    priority = 0
                return priority, score

            return _validate_decoded_text(str(max(matches, key=decoding_score)))
    return _validate_decoded_text(text)


def _paragraph_text(element: Any) -> str:
    parts: list[str] = []
    for node in element.iter():
        if node.tag == f"{W}t":
            parts.append(node.text or "")
        elif node.tag == f"{W}tab":
            parts.append("\t")
        elif node.tag in (f"{W}br", f"{W}cr"):
            parts.append("\n")
    return "".join(parts)


def _block_text(element: Any) -> str:
    if element.tag == f"{W}p":
        return _paragraph_text(element)
    if element.tag == f"{W}tbl":
        rows: list[str] = []
        for row in element.findall(f"{W}tr"):
            cells: list[str] = []
            for cell in row.findall(f"{W}tc"):
                content = "\n".join(
                    part
                    for child in cell
                    if (part := _block_text(child)).strip()
                )
                cells.append(content)
            rows.append("\t".join(cells))
        return "\n".join(rows)
    return "\n".join(
        part for child in element if (part := _block_text(child)).strip()
    )


def _read_zip_part(archive: zipfile.ZipFile, name: str) -> bytes:
    try:
        info = archive.getinfo(name)
    except KeyError:
        raise DocumentConversionError(
            "CONVERSION_INVALID",
            f"DOCX is missing {name}",
        )
    if info.file_size > MAX_DOCX_UNCOMPRESSED_BYTES:
        raise DocumentConversionError("CONVERSION_LIMIT", "DOCX XML part exceeds the size limit")
    try:
        return archive.read(info)
    except (OSError, RuntimeError, zipfile.BadZipFile) as exc:
        raise DocumentConversionError("CONVERSION_INVALID", f"Unable to read {name}: {exc}")


def _extract_docx(path: Path) -> str:
    try:
        with zipfile.ZipFile(path) as archive:
            total = sum(info.file_size for info in archive.infolist())
            if total > MAX_DOCX_UNCOMPRESSED_BYTES:
                raise DocumentConversionError(
                    "CONVERSION_LIMIT",
                    "DOCX uncompressed content exceeds the 128MB limit",
                )
            from defusedxml.ElementTree import fromstring

            parts: list[str] = []
            document = fromstring(_read_zip_part(archive, "word/document.xml"))
            body = document.find(f"{W}body")
            if body is None:
                raise DocumentConversionError("CONVERSION_INVALID", "DOCX document body is missing")
            parts.append(_block_text(body))
            for name in sorted(archive.namelist()):
                if re.fullmatch(r"word/(?:header|footer|footnotes|endnotes)\d+\.xml", name):
                    root = fromstring(_read_zip_part(archive, name))
                    text = _block_text(root)
                    if text.strip():
                        parts.append(text)
            return "\n\n".join(part for part in parts if part.strip())
    except DocumentConversionError:
        raise
    except (OSError, zipfile.BadZipFile, ValueError) as exc:
        raise DocumentConversionError("CONVERSION_INVALID", f"Invalid DOCX file: {exc}")


def _read_ole_stream(ole: Any, name: str) -> bytes:
    if not ole.exists(name):
        raise DocumentConversionError("CONVERSION_INVALID", f"DOC is missing the {name} stream")
    size = ole.get_size(name)
    if size > MAX_DOC_STREAM_BYTES:
        raise DocumentConversionError("CONVERSION_LIMIT", f"DOC {name} stream exceeds the 128MB limit")
    return ole.openstream(name).read()


def _piece_table(table: bytes, offset: int, size: int) -> tuple[list[tuple[int, int, int, int]], int]:
    if offset < 0 or size < 4 or offset + size > len(table):
        raise DocumentConversionError("CONVERSION_INVALID", "DOC piece table is outside the table stream")
    data = table[offset : offset + size]
    position = 0
    while position < len(data):
        kind = data[position]
        position += 1
        if kind == 0x01:
            if position + 2 > len(data):
                break
            position += 2 + _u16(data, position)
            continue
        if kind == 0x02:
            if position + 4 > len(data):
                break
            length = _u32(data, position)
            position += 4
            if length < 4 or position + length > len(data):
                break
            plc = data[position : position + length]
            if (length - 4) % 12 != 0:
                break
            count = (length - 4) // 12
            if count > 1_000_000:
                raise DocumentConversionError("CONVERSION_LIMIT", "DOC piece count exceeds the limit")
            cp_start = 4 * (count + 1)
            cps = [_u32(plc, index * 4) for index in range(count + 1)]
            if any(current > following for current, following in zip(cps, cps[1:])):
                break
            pieces: list[tuple[int, int, int, int]] = []
            for index in range(count):
                pcd = plc[cp_start + index * 8 : cp_start + (index + 1) * 8]
                raw_fc = _u32(pcd, 2)
                compressed = (raw_fc >> 30) & 1
                pieces.append((cps[index], cps[index + 1], raw_fc, compressed))
            if pieces:
                return pieces, cps[-1]
            break
        break
    raise DocumentConversionError("CONVERSION_INVALID", "DOC piece table is missing or corrupt")


def _extract_doc(path: Path) -> str:
    try:
        import olefile
    except ImportError:
        raise DocumentConversionError("CONVERSION_RUNTIME", "The DOC parser is not installed")

    if not olefile.isOleFile(str(path)):
        raise DocumentConversionError("CONVERSION_INVALID", "The DOC file is not a valid OLE document")
    try:
        with olefile.OleFileIO(str(path)) as ole:
            word = _read_ole_stream(ole, "WordDocument")
            if len(word) < 0x1AA or _u16(word, 0) != 0xA5EC:
                raise DocumentConversionError("CONVERSION_INVALID", "DOC Word information block is invalid")
            flags = _u16(word, 0x0A)
            if flags & 0x0100:
                raise DocumentConversionError(
                    "CONVERSION_ENCRYPTED",
                    "Encrypted DOC files are not supported; remove the password and upload again",
                )
            table_name = "1Table" if flags & 0x0200 else "0Table"
            table = _read_ole_stream(ole, table_name)
            csw = _u16(word, 0x20)
            if csw > 1024:
                raise DocumentConversionError("CONVERSION_INVALID", "DOC FIB is corrupt")
            cslw_offset = 0x22 + csw * 2
            if cslw_offset + 2 > len(word):
                raise DocumentConversionError("CONVERSION_INVALID", "DOC FIB is truncated")
            cslw = _u16(word, cslw_offset)
            if cslw > 1024:
                raise DocumentConversionError("CONVERSION_INVALID", "DOC FIB is corrupt")
            lw_offset = cslw_offset + 2
            if lw_offset + cslw * 4 + 2 > len(word):
                raise DocumentConversionError("CONVERSION_INVALID", "DOC FIB is truncated")
            ccp_text = _u32(word, lw_offset + 12)
            blob_offset = lw_offset + cslw * 4
            pair_count = _u16(word, blob_offset)
            if pair_count <= 33 or blob_offset + 2 + pair_count * 8 > len(word):
                raise DocumentConversionError("CONVERSION_INVALID", "DOC FIB does not contain a piece table")
            clx_offset = _u32(word, blob_offset + 2 + 33 * 8)
            clx_size = _u32(word, blob_offset + 2 + 33 * 8 + 4)
            pieces, piece_characters = _piece_table(table, clx_offset, clx_size)
            if ccp_text and piece_characters < ccp_text:
                raise DocumentConversionError(
                    "CONVERSION_INVALID",
                    "DOC piece table does not cover the main document text",
                )
            lid_fe = _u16(word, 0x2E)
            ansi_encoding = ANSI_CODEPAGES.get(lid_fe, "cp1252")
            chunks: list[str] = []
            total_characters = 0
            for _start, end, raw_fc, compressed in pieces:
                if total_characters >= ccp_text:
                    break
                count = min(end - _start, ccp_text - total_characters)
                if count <= 0:
                    continue
                if compressed:
                    file_offset = (raw_fc & 0x3FFFFFFF) >> 1
                    byte_count = count
                    raw = word[file_offset : file_offset + byte_count]
                    if len(raw) != byte_count:
                        raise DocumentConversionError("CONVERSION_INVALID", "DOC text piece is truncated")
                    chunks.append(raw.decode(ansi_encoding, errors="replace"))
                else:
                    file_offset = raw_fc
                    byte_count = count * 2
                    raw = word[file_offset : file_offset + byte_count]
                    if len(raw) != byte_count:
                        raise DocumentConversionError("CONVERSION_INVALID", "DOC Unicode text piece is truncated")
                    chunks.append(raw.decode("utf-16le", errors="replace"))
                total_characters += count
            return _clean_text("".join(chunks))
    except DocumentConversionError:
        raise
    except (OSError, ValueError, IndexError) as exc:
        raise DocumentConversionError("CONVERSION_INVALID", f"Invalid DOC file: {exc}")


def _wrap_line(line: str, font_name: str, font_size: float, max_width: float) -> list[str]:
    if not line:
        return [""]
    from reportlab.pdfbase import pdfmetrics

    lines: list[str] = []
    current: list[str] = []
    width = 0.0
    for char in line:
        char_width = pdfmetrics.stringWidth(char, font_name, font_size)
        if current and width + char_width > max_width:
            lines.append("".join(current))
            current = []
            width = 0.0
        current.append(char)
        width += char_width
    lines.append("".join(current))
    return lines


def _build_pdf(text: str, output_path: Path, title: str) -> int:
    try:
        from reportlab.lib.pagesizes import A4
        from reportlab.lib.styles import ParagraphStyle
        from reportlab.pdfbase import pdfmetrics
        from reportlab.pdfbase.ttfonts import TTFont
        from reportlab.platypus import SimpleDocTemplate, XPreformatted
        import pypdfium2 as pdfium
    except ImportError as exc:
        raise DocumentConversionError("CONVERSION_RUNTIME", f"PDF conversion runtime is incomplete: {exc}")

    font_name = "OteamDocument"
    font_path = Path(__file__).resolve().parent / "fonts" / "WenQuanYiMicroHei.ttc"
    if not font_path.is_file():
        raise DocumentConversionError("CONVERSION_RUNTIME", "PDF conversion font is missing")
    pdfmetrics.registerFont(TTFont(font_name, str(font_path), subfontIndex=0))
    font_size = 9
    leading = 13
    margin = 40
    max_width = A4[0] - margin * 2
    style = ParagraphStyle(
        "oteam-document",
        fontName=font_name,
        fontSize=font_size,
        leading=leading,
        spaceAfter=0,
        allowWidows=1,
        allowOrphans=1,
    )
    document = SimpleDocTemplate(
        str(output_path),
        pagesize=A4,
        leftMargin=margin,
        rightMargin=margin,
        topMargin=margin,
        bottomMargin=margin,
        title=title,
        author="oteam",
    )
    story: list[XPreformatted] = []
    batch: list[str] = []
    for line in text.split("\n"):
        batch.extend(_wrap_line(line, font_name, font_size, max_width))
        if len(batch) >= 200:
            story.append(XPreformatted(escape("\n".join(batch)), style))
            batch = []
    if batch:
        story.append(XPreformatted(escape("\n".join(batch)), style))
    if not story:
        raise DocumentConversionError("CONVERSION_EMPTY", "The document contains no extractable text")
    try:
        document.build(story)
        pdf = pdfium.PdfDocument(str(output_path))
        try:
            if len(pdf) == 0:
                raise DocumentConversionError("CONVERSION_INVALID", "Generated PDF has no pages")
            text_page = pdf[0].get_textpage()
            if not text_page.get_text_range().strip():
                raise DocumentConversionError(
                    "CONVERSION_INVALID",
                    "Generated PDF has no extractable text",
                )
            return len(pdf)
        finally:
            pdf.close()
    except DocumentConversionError:
        raise
    except Exception as exc:
        raise DocumentConversionError("CONVERSION_PDF", f"Unable to generate PDF: {exc}")


def _extension(name: str) -> str:
    return Path(name).suffix.lower().lstrip(".")


def convert_document(source_path: str, output_path: str, original_name: str) -> dict[str, Any]:
    source = Path(source_path)
    output = Path(output_path)
    if source.resolve() == output.resolve():
        raise DocumentConversionError("CONVERSION_INVALID", "Source and output paths must differ")
    try:
        if source.stat().st_size > MAX_INPUT_BYTES:
            raise DocumentConversionError("CONVERSION_LIMIT", "Source document exceeds the 50MB limit")
    except OSError as exc:
        raise DocumentConversionError("CONVERSION_INVALID", f"Unable to read source document: {exc}")
    if not output.parent.is_dir():
        raise DocumentConversionError("CONVERSION_INVALID", "Output directory does not exist")

    extension = _extension(original_name)
    handle, temporary_name = tempfile.mkstemp(prefix=".oteam-convert-", suffix=".pdf", dir=output.parent)
    os.close(handle)
    temporary = Path(temporary_name)
    try:
        if extension == "pdf":
            with source.open("rb") as stream:
                if stream.read(5) != b"%PDF-":
                    raise DocumentConversionError("CONVERSION_INVALID", "The PDF header is invalid")
            shutil.copyfile(source, temporary)
            import pypdfium2 as pdfium

            pdf = pdfium.PdfDocument(str(temporary))
            try:
                if len(pdf) == 0:
                    raise DocumentConversionError("CONVERSION_INVALID", "The PDF has no pages")
                result = {"format": "pdf", "characters": 0, "pageCount": len(pdf)}
            finally:
                pdf.close()
        else:
            if extension == "docx":
                text = _extract_docx(source)
            elif extension == "doc":
                text = _extract_doc(source)
            else:
                try:
                    text = _decode_text(source.read_bytes())
                except OSError as exc:
                    raise DocumentConversionError("CONVERSION_INVALID", f"Unable to read source document: {exc}")
            text = _clean_text(text)
            page_count = _build_pdf(text, temporary, original_name)
            result = {"format": extension or "text", "characters": len(text), "pageCount": page_count}
        os.replace(temporary, output)
        return result
    finally:
        temporary.unlink(missing_ok=True)
