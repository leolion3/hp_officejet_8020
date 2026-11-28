"""Stateless HTTP Basic and Digest authentication adapter for HP EWS/LEDM."""

from __future__ import annotations

from collections.abc import Generator

import httpx


class HpAdaptiveAuth(httpx.Auth):
    """Stateless httpx.Auth supporting Basic, Digest, or automatic 401 negotiation."""

    requires_request_body = True

    def __init__(self, username: str, password: str, mode: str = "auto") -> None:
        self._username = username
        self._password = password
        self._mode = mode.lower()

    def auth_flow(self, request: httpx.Request) -> Generator[httpx.Request, httpx.Response, None]:
        """Apply explicit HTTP auth or negotiate Basic/Digest on a 401 challenge.

        Hoare Triple:
            {P}: request is a valid httpx.Request; mode in {'auto', 'basic', 'digest'}.
            C:   Delegate directly for explicit modes, or probe and negotiate on HTTP 401.
            {Q}: Yields authenticated request(s) without storing cross-request mutable state.
        """
        if self._mode == "basic":
            yield from self._basic_auth().auth_flow(request)
            return
        if self._mode == "digest":
            yield from self._digest_auth().auth_flow(request)
            return
        yield from self._negotiate_flow(request)

    def _negotiate_flow(
        self, request: httpx.Request
    ) -> Generator[httpx.Request, httpx.Response, None]:
        response = yield request
        if response.status_code != 401:
            return
        delegate = self._select_delegate(response.headers.get("www-authenticate", ""))
        yield from delegate.auth_flow(request)

    def _select_delegate(self, www_authenticate: str) -> httpx.Auth:
        if "digest" in www_authenticate.lower():
            return self._digest_auth()
        return self._basic_auth()

    def _basic_auth(self) -> httpx.BasicAuth:
        return httpx.BasicAuth(self._username, self._password)

    def _digest_auth(self) -> httpx.DigestAuth:
        return httpx.DigestAuth(self._username, self._password)
