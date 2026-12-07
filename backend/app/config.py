"""Environment-driven settings for the HP printer gateway."""

from __future__ import annotations

from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class PrinterSettings(BaseSettings):
    """Validated runtime configuration loaded from environment variables."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    printer_host: str = Field(default="192.0.2.50")
    printer_scheme: Literal["http", "https"] = Field(default="https")
    printer_port: int = Field(default=443, ge=1, le=65535)
    printer_escl_port: int = Field(default=443, ge=1, le=65535)
    printer_ipp_scheme: Literal["http", "https"] = Field(default="http")
    printer_ipp_port: int = Field(default=631, ge=1, le=65535)
    printer_username: str = Field(default="admin")
    printer_password: SecretStr | None = Field(default=None)
    printer_auth_mode: Literal["auto", "basic", "digest"] = Field(default="auto")
    admin_lock_enabled: bool = Field(default=False)
    public_ipp_port: int = Field(default=631, ge=1, le=65535)
    docforge_url: str = Field(default="")
    docforge_api_key: SecretStr | None = Field(default=None)
    docforge_password: SecretStr | None = Field(default=None)
    docforge_verify_tls: bool = Field(default=False)
    printer_verify_tls: bool = Field(default=False)
    printer_ca_bundle: str | None = Field(default=None)
    printer_max_concurrency: int = Field(default=2, ge=1, le=16)
    printer_max_connections: int = Field(default=10, ge=2, le=100)
    default_timeout_sec: float = Field(default=10.0, gt=0.0)
    scan_timeout_sec: float = Field(default=150.0, gt=0.0)
    print_timeout_sec: float = Field(default=45.0, gt=0.0)
    max_upload_bytes: int = Field(default=50 * 1024 * 1024, ge=1024)
    data_dir: str = Field(default="/app/data")
    log_level: str = Field(default="INFO")

    @property
    def base_url(self) -> str:
        """Return base HTTP/HTTPS URL for LEDM endpoints."""
        return f"{self.printer_scheme}://{self.printer_host}:{self.printer_port}"

    @property
    def escl_base_url(self) -> str:
        """Return base HTTP/HTTPS URL for eSCL scanner endpoints."""
        return f"{self.printer_scheme}://{self.printer_host}:{self.printer_escl_port}"

    @property
    def ipp_url(self) -> str:
        """Return IPP/IPPS target URL for direct Print-Job submission."""
        return f"{self.printer_ipp_scheme}://{self.printer_host}:{self.printer_ipp_port}/ipp/print"

    @property
    def has_credentials(self) -> bool:
        """Return True when a non-empty printer password is configured."""
        return bool(self.printer_password and self.printer_password.get_secret_value())


def load_settings() -> PrinterSettings:
    """Instantiate and validate application settings from environment variables.

    Hoare Triple:
        {P}: Process environment variables satisfy PrinterSettings constraints.
        C:   Construct PrinterSettings via Pydantic validation.
        {Q}: Returns an immutable, validated PrinterSettings instance.
    """
    return PrinterSettings()
