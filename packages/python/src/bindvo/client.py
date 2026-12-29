from __future__ import annotations

import asyncio
import math
import random
import re
import time
from email.utils import parsedate_to_datetime
from typing import Any, AsyncIterator, Awaitable, Iterator
from urllib.parse import quote
from uuid import uuid4

import httpx

from .errors import ERRORS, BindvoError, NetworkError, ServiceUnavailableError
from .resources import OPERATIONS, Data, Resources


def _headers(
    api_key: str | None, api_version: str, workspace_id: str | None
) -> dict[str, str]:
    headers = {"Bindvo-Version": api_version, "Accept": "application/json"}
    if api_key:
        headers["Authorization"] = "Bearer " + api_key
    if workspace_id:
        headers["X-Bindvo-Workspace-Id"] = workspace_id
    return headers


def _prepare(
    client: httpx.Client | httpx.AsyncClient,
    operation: str,
    *ids: str,
    query: Data | None = None,
    body: Data | None = None,
    idempotency_key: str | None = None,
) -> httpx.Request:
    method, route = OPERATIONS[operation]
    keys = re.findall(r"{(\w+)}", route)
    if len(keys) != len(ids) or any(value in ("", ".", "..") for value in ids):
        raise ValueError("Invalid path parameters")
    path = route.format(**{key: quote(value, safe="") for key, value in zip(keys, ids)})
    headers = {}
    if method not in ("GET", "HEAD"):
        headers["Idempotency-Key"] = (
            str(uuid4()) if idempotency_key is None else idempotency_key
        )
    params = {k: v for k, v in (query or {}).items() if v is not None}
    return client.build_request(method, path, params=params, json=body, headers=headers)


def _decode(response: httpx.Response) -> Data:
    status = response.status_code
    try:
        data = (
            {}
            if status == 204 or response.request.method == "HEAD"
            else response.json()
        )
    except ValueError:
        data = None
    request_id = response.headers.get("x-request-id")
    if response.is_success and isinstance(data, dict):
        if request_id:
            data["requestId"] = request_id
        return data
    data = data if isinstance(data, dict) else {}
    details = data.get("error")
    details = details.copy() if isinstance(details, dict) else {}
    code = (
        details.pop("code", None)
        or data.get("errorCode")
        or ("rate_limited" if status == 429 else "http_error")
    )
    message = details.pop("message", "API request failed.")
    details.pop("status", None)
    details.setdefault("requestId", request_id or data.get("requestId"))
    for key in ("fieldErrors", "requiredScope"):
        details.setdefault(key, data.get(key))
    retry = response.headers.get("retry-after")
    if retry:
        try:
            seconds = (
                float(retry)
                if retry.isdecimal()
                else parsedate_to_datetime(retry).timestamp() - time.time()
            )
            details["retryAfterSeconds"] = max(0.0, seconds)
        except (ValueError, OverflowError, TypeError):
            pass
    error = ERRORS.get(code, ERRORS.get(status, BindvoError))
    raise error(message, status, code, **details)


def _validate(timeout: float, max_retries: int) -> None:
    if not math.isfinite(timeout) or timeout <= 0:
        raise ValueError("Expected a positive timeout")
    if not isinstance(max_retries, int) or max_retries < 0:
        raise ValueError("Expected a non-negative retry count")


def _delay(exc: Exception, attempt: int, retries: int) -> float:
    if isinstance(exc, BindvoError):
        error = exc
    elif isinstance(exc, httpx.TimeoutException):
        error = ServiceUnavailableError("Request timed out.", 504, "timeout")
    else:
        error = NetworkError("Unable to reach the API.", 0, "network_error")
    delay = max(
        error.retry_after_seconds or 0,
        random.uniform(0, min(10, 0.25 * 2 ** min(attempt, 6))),
    )
    if not error.retryable or attempt >= retries or delay > 2147483:
        raise error
    return delay


def _advance(data: Data, query: Data, seen: set[Any]) -> bool:
    page = data.get("pagination") or {}
    cursor = page.get("next_cursor")
    if not page.get("has_more") or not cursor:
        return False
    if cursor in seen:
        raise ValueError("Repeated pagination cursor")
    seen.add(cursor)
    query.pop("starting_after", None)
    query["cursor"] = cursor
    return True


class Client(Resources[Data, Iterator[Data]]):
    def __init__(
        self,
        api_key: str | None = None,
        *,
        base_url: str = "https://bindvo.com",
        api_version: str = "2026-12-28",
        workspace_id: str | None = None,
        timeout: float = 15,
        max_retries: int = 2,
        transport: httpx.BaseTransport | None = None,
    ):
        _validate(timeout, max_retries)
        self.max_retries = max_retries
        self._http = httpx.Client(
            base_url=base_url,
            timeout=timeout,
            transport=transport,
            headers=_headers(api_key, api_version, workspace_id),
        )
        super().__init__(self.request, self._iterate)

    def request(
        self,
        operation: str,
        *ids: str,
        query: Data | None = None,
        body: Data | None = None,
        idempotency_key: str | None = None,
    ) -> Data:
        request = _prepare(
            self._http,
            operation,
            *ids,
            query=query,
            body=body,
            idempotency_key=idempotency_key,
        )
        attempt = 0
        while True:
            try:
                return _decode(self._http.send(request))
            except (httpx.RequestError, BindvoError) as exc:
                time.sleep(_delay(exc, attempt, self.max_retries))
                attempt += 1

    def _iterate(
        self, field: str, operation: str, *ids: str, query: Data
    ) -> Iterator[Data]:
        seen = {query.get("cursor"), query.get("starting_after")}
        while True:
            data = self.request(operation, *ids, query=query)
            for item in data[field]:
                yield item
            if not _advance(data, query, seen):
                break

    def close(self) -> None:
        self._http.close()

    def __enter__(self) -> Client:
        return self

    def __exit__(self, *args: Any) -> None:
        self.close()


class AsyncClient(Resources[Awaitable[Data], AsyncIterator[Data]]):
    def __init__(
        self,
        api_key: str | None = None,
        *,
        base_url: str = "https://bindvo.com",
        api_version: str = "2026-12-28",
        workspace_id: str | None = None,
        timeout: float = 15,
        max_retries: int = 2,
        transport: httpx.AsyncBaseTransport | None = None,
    ):
        _validate(timeout, max_retries)
        self.max_retries = max_retries
        self._http = httpx.AsyncClient(
            base_url=base_url,
            timeout=timeout,
            transport=transport,
            headers=_headers(api_key, api_version, workspace_id),
        )
        super().__init__(self.request, self._iterate)

    async def request(
        self,
        operation: str,
        *ids: str,
        query: Data | None = None,
        body: Data | None = None,
        idempotency_key: str | None = None,
    ) -> Data:
        request = _prepare(
            self._http,
            operation,
            *ids,
            query=query,
            body=body,
            idempotency_key=idempotency_key,
        )
        attempt = 0
        while True:
            try:
                return _decode(await self._http.send(request))
            except (httpx.RequestError, BindvoError) as exc:
                await asyncio.sleep(_delay(exc, attempt, self.max_retries))
                attempt += 1

    async def _iterate(
        self, field: str, operation: str, *ids: str, query: Data
    ) -> AsyncIterator[Data]:
        seen = {query.get("cursor"), query.get("starting_after")}
        while True:
            data = await self.request(operation, *ids, query=query)
            for item in data[field]:
                yield item
            if not _advance(data, query, seen):
                break

    async def aclose(self) -> None:
        await self._http.aclose()

    async def __aenter__(self) -> AsyncClient:
        return self

    async def __aexit__(self, *args: Any) -> None:
        await self.aclose()
