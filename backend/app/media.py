"""Image normalization, PDF page slicing, edge-detection auto-crop, and multi-page assembly."""

from __future__ import annotations

import io
from itertools import zip_longest
from typing import TypeVar
import zipfile

from PIL import Image, ImageChops, ImageFilter, ImageOps
from pypdf import PageObject, PdfReader, PdfWriter

from app.exceptions import PrinterValidationError

_T = TypeVar("_T")

_NATIVE_PRINT_MIMES = frozenset({"application/pdf", "image/jpeg"})


def prepare_print_document(
    filename: str, mime_type: str, payload: bytes, page_range: str
) -> tuple[bytes, str]:
    """Normalize uploaded document into HP-native PDF or JPEG and apply PDF page range.

    Hoare Triple:
        {P}: payload is non-empty bytes; page_range is empty or comma/dash page spec.
        C:   Slice PDF pages if requested, or transcode PNG/WebP/BMP images to RGB JPEG.
        {Q}: Returns (normalized_bytes, native_mime) accepted by HP IPP 2.0 without 0x040a.
    """
    detected = _detect_mime(filename, mime_type, payload)
    if detected == "application/pdf":
        sliced = _slice_pdf(payload, page_range) if page_range.strip() else payload
        return sliced, "application/pdf"
    if detected == "image/jpeg":
        return payload, "image/jpeg"
    return _convert_image_to_jpeg(payload), "image/jpeg"


def process_scan_pages(
    pages: list[bytes], requested_format: str, apply_edge_crop: bool
) -> tuple[bytes, str, str]:
    """Apply optional edge-detection auto-crop and assemble single or multi-page scan output.

    Hoare Triple:
        {P}: pages is non-empty list of scanned page bytes (JPEG or PDF).
        C:   Crop document edges if enabled, then merge into PDF, single JPEG, or ZIP.
        {Q}: Returns (output_bytes, content_type, extension).
    """
    if not pages:
        raise PrinterValidationError("Scanner returned zero pages.")
    if apply_edge_crop:
        cropped = [_auto_crop_edges(page) for page in pages]
        return _package_images(cropped, requested_format)
    if requested_format == "application/pdf":
        return _merge_pdfs(pages), "application/pdf", "pdf"
    return _package_raw_jpegs(pages)


def assemble_duplex_pdf(
    odd_pages: list[bytes],
    even_pages: list[bytes],
    apply_edge_crop: bool,
    reverse_even: bool = True,
    rotate_even_180: bool = False,
) -> tuple[bytes, int]:
    """Interleave Pass 1 (odd) and Pass 2 (even) scans into a single ordered PDF.

    Hoare Triple:
        {P}: odd_pages is a non-empty list of scanned page payloads; even_pages may be empty.
        C:   Optionally reverse/rotate even pages, apply edge crop if enabled, interleave
             (1, 2, 3, 4, ...), and serialize into one multi-page PDF.
        {Q}: Returns (pdf_bytes, total_page_count) with pages in sequential reading order.
    """
    if not odd_pages:
        raise PrinterValidationError("Scanner returned zero front-side pages.")
    if apply_edge_crop:
        ordered_even = list(reversed(even_pages)) if reverse_even else list(even_pages)
        return _assemble_cropped_duplex_pdf(odd_pages, ordered_even, rotate_even_180)
    return _assemble_pdf_duplex(odd_pages, even_pages, reverse_even, rotate_even_180)


def split_pdf_pages(chunks: list[bytes]) -> list[bytes]:
    """Expand any multi-page PDF chunks (e.g. HP eSCL bundled ADF PDFs) into 1-page PDFs.

    Hoare Triple:
        {P}: chunks is a list of raw scanned page payloads (PDF or image bytes).
        C:   Leave single-page PDFs and image payloads untouched; split multi-page PDFs
             into individual standalone 1-page PDF byte buffers in original order.
        {Q}: Returns list where each element corresponds to exactly one physical page.
    """
    expanded: list[bytes] = []
    # Loop invariant: expanded contains 1-page payloads for all chunks processed so far.
    for chunk in chunks:
        if not chunk.startswith(b"%PDF"):
            expanded.append(chunk)
            continue
        reader = PdfReader(io.BytesIO(chunk))
        if len(reader.pages) <= 1:
            expanded.append(chunk)
            continue
        for page in reader.pages:
            writer = PdfWriter()
            writer.add_page(page)
            buf = io.BytesIO()
            writer.write(buf)
            expanded.append(buf.getvalue())
    return expanded


def reorganize_pdf(payload: bytes, operations: list[tuple[int, int]]) -> bytes:
    """Reorder, filter, and losslessly rotate pages of a PDF document.

    Hoare Triple:
        {P}: payload is valid PDF bytes; operations is a non-empty list of (0-based page_index, rotation_deg).
        C:   Validate indices and rotations in {0, 90, 180, 270}, assemble selected pages into a new PDF.
        {Q}: Returns valid PDF bytes containing the reorganized pages in exact requested order.
    """
    if not payload or not payload.startswith(b"%PDF"):
        raise PrinterValidationError("Input document must be a valid PDF.")
    if not operations:
        raise PrinterValidationError("At least one page must remain in the PDF.")
    try:
        reader = PdfReader(io.BytesIO(payload))
    except Exception as exc:
        raise PrinterValidationError(f"Unable to read PDF document: {exc}") from exc
    total = len(reader.pages)
    writer = PdfWriter()
    # Loop invariant: writer holds all validated, oriented pages from prior entries in operations.
    for page_index, rotation in operations:
        if page_index < 0 or page_index >= total:
            raise PrinterValidationError(
                f"Page index {page_index + 1} out of bounds (1..{total})."
            )
        if rotation not in (0, 90, 180, 270):
            raise PrinterValidationError("Page rotation must be one of 0, 90, 180, or 270 degrees.")
        added = writer.add_page(reader.pages[page_index])
        if rotation:
            added.rotate(rotation)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def _detect_mime(filename: str, mime_type: str, payload: bytes) -> str:
    if payload.startswith(b"%PDF"):
        return "application/pdf"
    if payload.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    lower = filename.lower()
    if lower.endswith(".pdf"):
        return "application/pdf"
    if lower.endswith((".jpg", ".jpeg")):
        return "image/jpeg"
    return mime_type.lower()


def _convert_image_to_jpeg(payload: bytes) -> bytes:
    try:
        with Image.open(io.BytesIO(payload)) as img:
            rgb = ImageOps.exif_transpose(img).convert("RGB")
            buf = io.BytesIO()
            rgb.save(buf, format="JPEG", quality=92, optimize=True)
            return buf.getvalue()
    except Exception as exc:
        raise PrinterValidationError(f"Unsupported or unreadable document format: {exc}") from exc


def _slice_pdf(payload: bytes, page_range: str) -> bytes:
    try:
        reader = PdfReader(io.BytesIO(payload))
        indices = _parse_page_indices(page_range, len(reader.pages))
        writer = PdfWriter()
        # Loop invariant: writer contains all selected pages prior to idx in order.
        for idx in indices:
            writer.add_page(reader.pages[idx])
        buf = io.BytesIO()
        writer.write(buf)
        return buf.getvalue()
    except PrinterValidationError:
        raise
    except Exception as exc:
        raise PrinterValidationError(f"Failed to process PDF page range: {exc}") from exc


def _parse_page_indices(spec: str, total_pages: int) -> list[int]:
    indices: list[int] = []
    # Loop invariant: indices holds valid 0-based page numbers parsed from earlier tokens.
    for token in spec.split(","):
        _extend_range_token(indices, token.strip(), total_pages)
    if not indices:
        raise PrinterValidationError("Page range matched zero pages in document.")
    return indices


def _extend_range_token(indices: list[int], token: str, total_pages: int) -> None:
    if not token:
        return
    start, end = _parse_bounds(token, total_pages)
    indices.extend(range(start - 1, end))


def _parse_bounds(token: str, total_pages: int) -> tuple[int, int]:
    parts = token.split("-")
    if len(parts) == 1 and parts[0].isdigit():
        num = int(parts[0])
        return _validate_bounds(num, num, total_pages)
    if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
        return _validate_bounds(int(parts[0]), int(parts[1]), total_pages)
    raise PrinterValidationError(f"Invalid page range syntax: '{token}'. Use e.g. '1-3,5'.")


def _validate_bounds(start: int, end: int, total_pages: int) -> tuple[int, int]:
    if start < 1 or end < start or end > total_pages:
        raise PrinterValidationError(f"Page range {start}-{end} out of bounds (1..{total_pages}).")
    return start, end


def _auto_crop_edges(jpeg_bytes: bytes) -> Image.Image:
    with Image.open(io.BytesIO(jpeg_bytes)) as img:
        rgb = img.convert("RGB")
        bbox = _detect_document_bbox(rgb)
        return rgb.crop(bbox) if bbox else rgb.copy()


def _detect_document_bbox(rgb: Image.Image) -> tuple[int, int, int, int] | None:
    gray = rgb.convert("L").filter(ImageFilter.GaussianBlur(radius=2))
    bg_luma = _sample_border_luma(gray)
    diff = ImageChops.difference(gray, Image.new("L", gray.size, bg_luma))
    mask = diff.point(lambda px: 255 if px > 18 else 0)
    bbox = mask.getbbox()
    return _pad_bbox(bbox, rgb.size, margin=16) if bbox else None


def _sample_border_luma(gray: Image.Image) -> int:
    w, h = gray.size
    x0, y0 = min(4, w - 1), min(4, h - 1)
    x1, y1 = max(0, w - 5), max(0, h - 5)
    samples = [gray.getpixel((x0, y0)), gray.getpixel((x1, y0)), gray.getpixel((x0, y1)), gray.getpixel((x1, y1))]
    return int(sum(samples) / len(samples))


def _pad_bbox(
    bbox: tuple[int, int, int, int], size: tuple[int, int], margin: int
) -> tuple[int, int, int, int]:
    left, top, right, bottom = bbox
    width, height = size
    return (max(0, left - margin), max(0, top - margin), min(width, right + margin), min(height, bottom + margin))


def _package_images(images: list[Image.Image], requested_format: str) -> tuple[bytes, str, str]:
    if requested_format == "application/pdf":
        buf = io.BytesIO()
        images[0].save(buf, format="PDF", resolution=300.0, save_all=True, append_images=images[1:])
        return buf.getvalue(), "application/pdf", "pdf"
    encoded = [_encode_jpeg(img) for img in images]
    return _package_raw_jpegs(encoded)


def _encode_jpeg(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=92)
    return buf.getvalue()


def _merge_pdfs(pages: list[bytes]) -> bytes:
    if len(pages) == 1:
        return pages[0]
    writer = PdfWriter()
    # Loop invariant: writer contains all pages from prior PDF chunks.
    for chunk in pages:
        writer.append(io.BytesIO(chunk))
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def _package_raw_jpegs(pages: list[bytes]) -> tuple[bytes, str, str]:
    if len(pages) == 1:
        return pages[0], "image/jpeg", "jpg"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_STORED) as archive:
        # Loop invariant: archive holds pages 1..idx as numbered JPEGs.
        for idx, page in enumerate(pages, start=1):
            archive.writestr(f"scan_page_{idx:02d}.jpg", page)
    return buf.getvalue(), "application/zip", "zip"


def _assemble_cropped_duplex_pdf(
    odd_pages: list[bytes], ordered_even: list[bytes], rotate_even_180: bool
) -> tuple[bytes, int]:
    odd_imgs = [_auto_crop_edges(raw) for raw in odd_pages]
    even_imgs = [_crop_and_orient_even(raw, rotate_even_180) for raw in ordered_even]
    combined = _interleave_lists(odd_imgs, even_imgs)
    pdf_bytes, _, _ = _package_images(combined, "application/pdf")
    return pdf_bytes, len(combined)


def _crop_and_orient_even(raw: bytes, rotate_180: bool) -> Image.Image:
    img = _auto_crop_edges(raw)
    return img.transpose(Image.Transpose.ROTATE_180) if rotate_180 else img


def _assemble_pdf_duplex(
    odd_pages: list[bytes],
    even_pages: list[bytes],
    reverse_even: bool,
    rotate_even_180: bool,
) -> tuple[bytes, int]:
    odd_pdf_pages = _extract_pdf_pages(odd_pages, rotate_180=False)
    even_pdf_pages = _extract_pdf_pages(even_pages, rotate_180=rotate_even_180)
    if reverse_even:
        even_pdf_pages = list(reversed(even_pdf_pages))
    combined = _interleave_lists(odd_pdf_pages, even_pdf_pages)
    writer = PdfWriter()
    # Loop invariant: writer contains interleaved pages 1..i in reading order.
    for page in combined:
        writer.add_page(page)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue(), len(combined)


def _extract_pdf_pages(chunks: list[bytes], rotate_180: bool) -> list[PageObject]:
    extracted: list[PageObject] = []
    # Loop invariant: extracted holds all oriented PageObjects from chunks visited so far.
    for chunk in chunks:
        pdf_chunk = chunk if chunk.startswith(b"%PDF") else _image_bytes_to_pdf_bytes(chunk)
        reader = PdfReader(io.BytesIO(pdf_chunk))
        for page in reader.pages:
            if rotate_180:
                page.rotate(180)
            extracted.append(page)
    return extracted


def _image_bytes_to_pdf_bytes(raw: bytes) -> bytes:
    with Image.open(io.BytesIO(raw)) as img:
        rgb = img.convert("RGB")
        buf = io.BytesIO()
        rgb.save(buf, format="PDF", resolution=300.0)
        return buf.getvalue()


def _interleave_lists(odd_items: list[_T], even_items: list[_T]) -> list[_T]:
    combined: list[_T] = []
    # Loop invariant: combined contains odd/even pairs in 1, 2, 3, 4... order for prior pairs.
    for odd_item, even_item in zip_longest(odd_items, even_items):
        if odd_item is not None:
            combined.append(odd_item)
        if even_item is not None:
            combined.append(even_item)
    return combined
