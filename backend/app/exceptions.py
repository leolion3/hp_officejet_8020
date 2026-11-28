"""Domain exceptions mapped cleanly to HTTP error responses."""

from __future__ import annotations


class PrinterGatewayError(Exception):
    """Raised when network or protocol communication with the printer fails."""


class PrinterValidationError(Exception):
    """Raised when caller parameters violate printer protocol or safety rules."""
