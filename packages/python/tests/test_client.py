import asyncio
import hmac
import json
import time
from email.utils import formatdate
from pathlib import Path

import httpx
import pytest

import bindvo
from bindvo.resources import OPERATIONS


def test_operation_parity():
    root = Path(__file__).resolve().parents[3]
    spec = root / "openapi.json"
    if not spec.exists():
        spec = root / "public" / "openapi.json"
    assert OPERATIONS == {
        op["operationId"]: (method.upper(), path)
        for path, methods in json.loads(spec.read_text())["paths"].items()
        for method, op in methods.items()
        if method in {"get", "head", "post", "put", "patch", "delete", "options", "trace"}
    }


def test_retry(monkeypatch):
    sleeps, calls = [], []
    monkeypatch.setattr(time, "sleep", sleeps.append)
    monkeypatch.setattr(time, "time", lambda: 1000)
    monkeypatch.setattr("random.uniform", lambda low, high: high)

    def handler(request):
        calls.append((request.headers["idempotency-key"], request.content))
        assert request.headers["authorization"] == "Bearer agency"
        assert request.headers["bindvo-version"] == "2026-12-28"
        assert request.headers["x-bindvo-workspace-id"] == "west"
        assert request.extensions["timeout"]["read"] == 7
        if len(calls) == 1:
            raise httpx.ConnectError("offline")
        if len(calls) == 2:
            return httpx.Response(
                503, headers={"retry-after": formatdate(1004, usegmt=True)}
            )
        return httpx.Response(200, json={}, headers={"x-request-id": "trace"})

    with bindvo.Client(
        "agency", workspace_id="west", timeout=7, transport=httpx.MockTransport(handler)
    ) as client:
        assert client.keys.create({"name": "Agency"})["requestId"] == "trace"
        assert len(calls) == 3 and len(set(calls)) == 1 and calls[0][0]
        assert sleeps == [0.25, 4]
        client.keys.revoke("a", idempotency_key="revoke-1")
        assert calls[-1][0] == "revoke-1"


def test_pages_and_paths():
    def handler(request):
        assert request.url.raw_path.startswith(b"/api/v1/webhooks/a%2Fb/deliveries?")
        assert "idempotency-key" not in request.headers
        query = request.url.params
        assert query["limit"] == "1"
        return httpx.Response(
            200,
            json={
                "deliveries": [query.get("cursor")],
                "pagination": {"has_more": True, "next_cursor": "a+b"},
            },
        )

    with bindvo.Client(transport=httpx.MockTransport(handler)) as client:
        rows = client.webhooks.iterate_deliveries("a/b", limit=1)
        assert next(rows) is None
        assert next(rows) == "a+b"
        with pytest.raises(ValueError, match="Repeated"):
            next(rows)
        with pytest.raises(ValueError):
            client.keys.revoke("..")


def test_async():
    sleeps = []

    async def sleep(delay):
        sleeps.append(delay)

    async def handler(request):
        if request.method == "HEAD":
            return httpx.Response(200)
        if request.method == "POST":
            assert request.headers["idempotency-key"] == "order-key"
            return httpx.Response(204)
        if not sleeps:
            return httpx.Response(429, headers={"Retry-After": "3"})
        assert request.url.params["state"] == "NY"
        more = "cursor" not in request.url.params
        return httpx.Response(
            200,
            json={
                "leads": [more],
                "pagination": {"has_more": more, "next_cursor": "n"},
            },
        )

    async def check():
        async with bindvo.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            assert [x async for x in client.leads.iterate(state="NY")] == [True, False]
            assert sleeps == [3]
            assert await client.health.head() == {}
            assert (
                await client.leads.create_order({}, idempotency_key="order-key") == {}
            )

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(asyncio, "sleep", sleep)
        asyncio.run(check())


@pytest.mark.parametrize(
    "code,cls",
    [
        ("invalid_api_key", bindvo.AuthenticationError),
        ("insufficient_scope", bindvo.PermissionError),
        ("invalid_api_version", bindvo.ValidationError),
        ("resource_not_found", bindvo.NotFoundError),
        ("idempotency_key_in_use", bindvo.ConflictError),
        ("upstream_unavailable", bindvo.ServiceUnavailableError),
        ("rate_limited", bindvo.RateLimitError),
        ("unknown", bindvo.BindvoError),
    ],
)
def test_errors(code, cls):
    def handler(request):
        return httpx.Response(
            500,
            headers={"retry-after": "2", "x-request-id": "trace"},
            json={
                "error": {
                    "code": code,
                    "message": "Rejected",
                    "type": "api_error",
                    "retryable": False,
                    "agentHint": "Check scope",
                    "param": "name",
                },
                "fieldErrors": {"name": "Invalid"},
            },
        )

    with (
        bindvo.Client(transport=httpx.MockTransport(handler)) as client,
        pytest.raises(cls) as caught,
    ):
        client.profile.get()
    e = caught.value
    assert e.status == 500 and e.code == code and not e.retryable
    assert (
        e.request_id == "trace"
        and e.retry_after_seconds == 2
        and e.field_errors == {"name": "Invalid"}
    )
    assert e.param == "name" and e.type == "api_error" and e.agent_hint == "Check scope"


@pytest.mark.parametrize(
    "cause,cls",
    [
        (httpx.ReadTimeout, bindvo.ServiceUnavailableError),
        (httpx.ConnectError, bindvo.NetworkError),
    ],
)
def test_transport_errors(cause, cls):
    def handler(request):
        raise cause("offline")

    with (
        bindvo.Client(max_retries=0, transport=httpx.MockTransport(handler)) as client,
        pytest.raises(cls),
    ):
        client.health.get()


def test_signature():
    t = int(time.time())
    raw = ' {"agency":"é"}\n'.encode()
    mac = hmac.digest(b"old", f"{t}.".encode() + raw, "sha256").hex()
    header = f"t={t},v1={'0' * 64},v1={mac}"
    verify = bindvo.verify_webhook_signature
    assert verify(raw, header, "current", "old")
    assert verify(raw.decode(), header, "old")
    assert not verify(raw.strip(), header, "old")
    assert not verify(raw, header, "current")
    assert not verify(raw, header + ",v1=bad", "old")
    assert not verify(raw, None, "old")
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(time, "time", lambda: t + 301)
        assert not verify(raw, header, "old")
