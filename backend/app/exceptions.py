"""Domain exceptions mapped cleanly to HTTP error responses."""

from __future__ import annotations


class PrinterGatewayError(Exception):
    """Raised when network or protocol communication with the printer fails."""


class PrinterValidationError(Exception):
    """Raised when caller parameters violate printer protocol or safety rules."""


class DuplexSessionNotFoundError(Exception):
    """Raised when a manual duplex scan session does not exist or has expired."""


class FlatbedSessionNotFoundError(Exception):
    """Raised when a multi-page flatbed scan session does not exist or has expired."""


class DuplexPageMismatchError(Exception):
    """Raised when Pass 2 scans a different page count than Pass 1 without override."""

    def __init__(self, session_id: str, odd_page_count: int, even_page_count: int) -> None:
        self.session_id = session_id
        self.odd_page_count = odd_page_count
        self.even_page_count = even_page_count
        super().__init__(
            f"Page count mismatch: front pass cached {odd_page_count} page(s), "
            f"but back pass scanned {even_page_count} page(s). "
            "Reload the back sides to retry, or combine anyway."
        )
