"""DocForge integration client & persisted config store (Print-from & Scan-to DocForge)."""

from __future__ import annotations

import asyncio
import json
import os
import re
import tempfile
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse

import httpx

from app.config import PrinterSettings
from app.exceptions import PrinterGatewayError, PrinterValidationError
from app.schemas import (
    DocForgeCategoryItem,
    DocForgeConfigUpdateRequest,
    DocForgeDocumentItem,
    DocForgeFolderItem,
    DocForgeProjectItem,
    DocForgeStatusResponse,
    DocForgeTagItem,
    DocForgeUploadResponse,
    DocForgeWorkspaceResponse,
)


@dataclass
class DocForgeConfig:
    """Resolved DocForge connection configuration."""

    url: str = ""
    api_key: str = ""
    password: str = ""
    verify_tls: bool = False


class DocForgeClient:
    """Async client bridging HP OfficeJet Web UI with a self-hosted DocForge Studio instance."""

    def __init__(
        self,
        settings: PrinterSettings,
        store_path: Path,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._settings = settings
        self._store_path = store_path
        self._transport = transport
        self._lock = asyncio.Lock()
        self._config = self._load_initial_config()

    @property
    def configured(self) -> bool:
        return bool(self._config.url)

    async def update_config(self, payload: DocForgeConfigUpdateRequest) -> DocForgeStatusResponse:
        """Persist updated DocForge URL and optional API key / password, then probe status."""
        clean_url = _normalize_docforge_url(payload.url)
        async with self._lock:
            api_key = self._config.api_key if payload.api_key is None else payload.api_key.strip()
            password = self._config.password if payload.password is None else payload.password.strip()
            if payload.clear_credentials:
                api_key = ""
                password = ""
            self._config = DocForgeConfig(
                url=clean_url,
                api_key=api_key,
                password=password,
                verify_tls=self._settings.docforge_verify_tls,
            )
            await asyncio.to_thread(self._persist_sync)
        return await self.get_status()

    async def get_status(self) -> DocForgeStatusResponse:
        """Check DocForge health endpoint and detect supported integration capabilities."""
        cfg = self._config
        if not cfg.url:
            return DocForgeStatusResponse(
                configured=False,
                reachable=False,
                url="",
                has_api_key=bool(cfg.api_key),
                has_password=bool(cfg.password),
            )
        try:
            async with self._make_client(cfg, timeout=6.0) as client:
                res = await client.get(f"{cfg.url}/api/health")
                if res.status_code != 200:
                    return DocForgeStatusResponse(
                        configured=True,
                        reachable=False,
                        url=cfg.url,
                        has_api_key=bool(cfg.api_key),
                        has_password=bool(cfg.password),
                        error=f"DocForge health check returned HTTP {res.status_code}.",
                    )
                data = res.json() if res.content else {}
                caps = data.get("capabilities") if isinstance(data, dict) else None
                scan_import = bool(caps.get("scanImport")) if isinstance(caps, dict) else False
                direct_pdf = bool(caps.get("directPdf")) if isinstance(caps, dict) else False
                return DocForgeStatusResponse(
                    configured=True,
                    reachable=True,
                    url=cfg.url,
                    edition=str(data.get("edition", "")),
                    demo_mode=bool(data.get("demoMode", False)),
                    scan_import_supported=scan_import,
                    direct_pdf_supported=direct_pdf,
                    has_api_key=bool(cfg.api_key),
                    has_password=bool(cfg.password),
                )
        except (httpx.HTTPError, ValueError) as exc:
            return DocForgeStatusResponse(
                configured=True,
                reachable=False,
                url=cfg.url,
                has_api_key=bool(cfg.api_key),
                has_password=bool(cfg.password),
                error=f"Cannot reach DocForge at {cfg.url}: {exc}",
            )

    async def list_workspace(self) -> DocForgeWorkspaceResponse:
        """Fetch DocForge documents alongside projects, folders, tags, and categories."""
        cfg = self._require_configured()
        async with self._make_client(cfg, timeout=15.0) as client:
            await self._ensure_authenticated(client, cfg)
            docs_res, meta_res = await asyncio.gather(
                client.get(f"{cfg.url}/api/documents"),
                client.get(f"{cfg.url}/api/workspace-meta"),
            )
            _raise_on_auth_or_error(docs_res, "list documents")
            docs_json = docs_res.json()
            raw_docs = docs_json.get("documents", []) if isinstance(docs_json, dict) else []
            meta_json = meta_res.json().get("meta", {}) if meta_res.status_code == 200 else {}

        documents = [
            DocForgeDocumentItem(
                id=str(d.get("id", "")),
                title=str(d.get("title") or "Untitled Document"),
                doc_type=str(d.get("docType") or "standard"),
                tags=[str(t) for t in d.get("tags", []) if isinstance(t, str)],
                folder_id=d.get("folderId") or None,
                project_id=d.get("projectId") or None,
                category_id=d.get("categoryId") or None,
                favorite=bool(d.get("favorite", False)),
                pinned=bool(d.get("pinned", False)),
                updated_at=str(d.get("updatedAt") or d.get("createdAt") or ""),
            )
            for d in raw_docs
            if isinstance(d, dict) and d.get("id")
        ]
        documents.sort(key=lambda item: (not item.pinned, item.updated_at), reverse=False)
        documents.sort(key=lambda item: item.updated_at, reverse=True)
        documents.sort(key=lambda item: not item.pinned)

        projects = [
            DocForgeProjectItem(
                id=str(p["id"]),
                name=str(p.get("name") or "Project"),
                color=str(p.get("color") or "#38bdf8"),
                status=str(p.get("status") or "active"),
            )
            for p in meta_json.get("projects", [])
            if isinstance(p, dict) and p.get("id")
        ]
        folders = [
            DocForgeFolderItem(
                id=str(f["id"]),
                name=str(f.get("name") or "Folder"),
                parent_id=f.get("parentId") or None,
                project_id=f.get("projectId") or None,
            )
            for f in meta_json.get("folders", [])
            if isinstance(f, dict) and f.get("id")
        ]
        tags = [
            DocForgeTagItem(
                id=str(t["id"]),
                name=str(t.get("name") or ""),
                color=str(t.get("color") or "#38bdf8"),
            )
            for t in meta_json.get("tags", [])
            if isinstance(t, dict) and t.get("id")
        ]
        categories = [
            DocForgeCategoryItem(
                id=str(c["id"]),
                name=str(c.get("name") or ""),
                color=str(c.get("color") or "#38bdf8"),
            )
            for c in meta_json.get("categories", [])
            if isinstance(c, dict) and c.get("id")
        ]
        return DocForgeWorkspaceResponse(
            url=cfg.url,
            documents=documents,
            projects=projects,
            folders=folders,
            tags=tags,
            categories=categories,
        )

    async def fetch_document_pdf(self, doc_id: str) -> tuple[bytes, str]:
        """Fetch a DocForge document as PDF (direct /pdf endpoint with automatic /api/render fallback)."""
        clean_id = _sanitize_doc_id(doc_id)
        cfg = self._require_configured()
        async with self._make_client(cfg, timeout=35.0) as client:
            await self._ensure_authenticated(client, cfg)
            direct = await client.get(f"{cfg.url}/api/documents/{clean_id}/pdf")
            if direct.status_code == 200 and direct.content:
                title = _extract_filename_stem(direct.headers.get("content-disposition"), clean_id)
                return direct.content, title
            if direct.status_code not in (404, 405):
                _raise_on_auth_or_error(direct, "fetch document PDF")

            # Fallback for existing DocForge instances without /api/documents/{id}/pdf
            doc_res = await client.get(f"{cfg.url}/api/documents/{clean_id}")
            _raise_on_auth_or_error(doc_res, "load document")
            doc = doc_res.json().get("document") if doc_res.content else None
            if not isinstance(doc, dict):
                raise PrinterGatewayError("DocForge returned an unexpected document response.")
            render_payload = {
                "documentId": clean_id,
                "title": doc.get("title") or "DocForge Document",
                "markdown": doc.get("content") or "",
                "cssTemplateId": doc.get("cssTemplateId") or "css-corporate",
                "applyBranding": doc.get("applyBranding", True),
                "showFooter": bool(doc.get("showFooter", False)),
                "extractMetadata": bool(doc.get("extractMetadata", False)),
                "rtl": bool(doc.get("rtl", False)),
                "letterForm": doc.get("letterForm"),
                "envelopeForm": doc.get("envelopeForm"),
                "certificateForm": doc.get("certificateForm"),
                "customForm": doc.get("customForm"),
                "isExport": True,
            }
            render_res = await client.post(f"{cfg.url}/api/render", json=render_payload)
            _raise_on_auth_or_error(render_res, "render document PDF")
            if not render_res.content:
                raise PrinterGatewayError("DocForge returned an empty PDF.")
            return render_res.content, str(doc.get("title") or clean_id)

    async def upload_scan(
        self,
        payload: bytes,
        filename: str,
        content_type: str,
        title: str,
        project_id: str | None = None,
        folder_id: str | None = None,
        category_id: str | None = None,
        tags: list[str] | None = None,
        source: str = "scanner",
        page_count: int | None = None,
    ) -> DocForgeUploadResponse:
        """Upload a scanned PDF/JPEG into DocForge via POST /api/documents/import-scan."""
        if not payload:
            raise PrinterValidationError("Scanned file cannot be empty.")
        cfg = self._require_configured()
        clean_title = title.strip() or Path(filename).stem or "Scanned Document"
        form_data: dict[str, str] = {
            "title": clean_title,
            "source": source,
            "tags": json.dumps(tags or []),
        }
        if project_id:
            form_data["projectId"] = project_id
        if folder_id:
            form_data["folderId"] = folder_id
        if category_id:
            form_data["categoryId"] = category_id
        if page_count is not None:
            form_data["pageCount"] = str(page_count)

        files = {"file": (filename or "scan.pdf", payload, content_type or "application/pdf")}
        async with self._make_client(cfg, timeout=45.0) as client:
            await self._ensure_authenticated(client, cfg)
            res = await client.post(
                f"{cfg.url}/api/documents/import-scan",
                data=form_data,
                files=files,
            )
            if res.status_code in (404, 405):
                raise PrinterGatewayError(
                    "Your DocForge instance does not yet expose POST /api/documents/import-scan. "
                    "Apply DOCFORGE_API_SPEC.md to DocForge to enable Scan-to-DocForge."
                )
            _raise_on_auth_or_error(res, "upload scan to DocForge")
            body = res.json() if res.content else {}
            doc = body.get("document") if isinstance(body, dict) else {}
            doc_id = str((doc or {}).get("id") or body.get("id") or "")
            open_url = str(body.get("openUrl") or f"{cfg.url}/?doc={doc_id}" if doc_id else cfg.url)
            if open_url.startswith("/"):
                open_url = f"{cfg.url}{open_url}"
            return DocForgeUploadResponse(
                ok=True,
                document_id=doc_id,
                title=str((doc or {}).get("title") or clean_title),
                open_url=open_url,
                message=f"Saved '{clean_title}' to DocForge.",
            )

    def _make_client(self, cfg: DocForgeConfig, timeout: float) -> httpx.AsyncClient:
        headers: dict[str, str] = {}
        if cfg.api_key:
            headers["Authorization"] = f"Bearer {cfg.api_key}"
            headers["X-API-Key"] = cfg.api_key
        kwargs: dict[str, object] = {
            "verify": cfg.verify_tls,
            "headers": headers,
            "timeout": timeout,
            "follow_redirects": True,
        }
        if self._transport is not None:
            kwargs["transport"] = self._transport
        return httpx.AsyncClient(**kwargs)  # type: ignore[arg-type]

    async def _ensure_authenticated(self, client: httpx.AsyncClient, cfg: DocForgeConfig) -> None:
        if cfg.api_key or not cfg.password:
            return
        res = await client.post(f"{cfg.url}/api/auth/login", json={"password": cfg.password})
        if res.status_code == 401:
            raise PrinterGatewayError("DocForge rejected the configured DOCFORGE_PASSWORD.")

    def _require_configured(self) -> DocForgeConfig:
        if not self._config.url:
            raise PrinterValidationError(
                "DocForge is not configured. Set DOCFORGE_URL in .env or Network & FW settings."
            )
        return self._config

    def _load_initial_config(self) -> DocForgeConfig:
        env_url = _normalize_docforge_url(self._settings.docforge_url)
        env_key = (
            self._settings.docforge_api_key.get_secret_value().strip()
            if self._settings.docforge_api_key is not None
            else ""
        )
        env_pwd = (
            self._settings.docforge_password.get_secret_value().strip()
            if self._settings.docforge_password is not None
            else ""
        )
        if self._store_path.exists():
            try:
                raw = json.loads(self._store_path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    return DocForgeConfig(
                        url=_normalize_docforge_url(str(raw.get("url", env_url))),
                        api_key=str(raw.get("api_key", env_key)),
                        password=str(raw.get("password", env_pwd)),
                        verify_tls=self._settings.docforge_verify_tls,
                    )
            except (OSError, json.JSONDecodeError):
                pass
        return DocForgeConfig(
            url=env_url,
            api_key=env_key,
            password=env_pwd,
            verify_tls=self._settings.docforge_verify_tls,
        )

    def _persist_sync(self) -> None:
        payload = json.dumps(
            {
                "url": self._config.url,
                "api_key": self._config.api_key,
                "password": self._config.password,
            },
            indent=2,
        )
        try:
            self._store_path.parent.mkdir(parents=True, exist_ok=True)
            fd, tmp_name = tempfile.mkstemp(dir=self._store_path.parent, suffix=".tmp")
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as handle:
                    handle.write(payload)
                os.replace(tmp_name, self._store_path)
            except OSError:
                try:
                    os.unlink(tmp_name)
                except OSError:
                    pass
                raise
        except OSError:
            pass


_VALID_DOC_ID = re.compile(r"^[A-Za-z0-9._-]{1,128}$")


def _sanitize_doc_id(doc_id: str) -> str:
    clean = doc_id.strip()
    if not _VALID_DOC_ID.match(clean):
        raise PrinterValidationError("Invalid DocForge document ID.")
    return clean


def _normalize_docforge_url(raw_url: str) -> str:
    cleaned = raw_url.strip().rstrip("/")
    if not cleaned:
        return ""
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise PrinterValidationError("DocForge URL must start with http:// or https://.")
    return cleaned


def _extract_filename_stem(disposition: str | None, fallback: str) -> str:
    if not disposition:
        return fallback
    match = re.search(r'filename="([^"]+)"', disposition)
    if match:
        return Path(match.group(1)).stem or fallback
    return fallback


def _raise_on_auth_or_error(response: httpx.Response, action: str) -> None:
    if response.status_code in (200, 201):
        return
    if response.status_code == 401:
        raise PrinterGatewayError(
            "DocForge authentication required. Configure DOCFORGE_API_KEY or DOCFORGE_PASSWORD."
        )
    detail = ""
    try:
        body = response.json()
        if isinstance(body, dict):
            detail = str(body.get("error") or body.get("detail") or "")
    except ValueError:
        detail = response.text[:200]
    raise PrinterGatewayError(
        f"DocForge failed to {action} (HTTP {response.status_code}){f': {detail}' if detail else '.'}"
    )
