# Bindvo for Python

Use Python 3.9 or later and `pip install bindvo`. Keep agency keys on your server.

```python
import os
from bindvo import Client

with Client(api_key=os.environ["BINDVO_API_KEY"]) as client:
    for carrier in client.carriers.iterate(category="Life", limit=25):
        print(carrier["slug"])
    page = client.contracts.list(limit=10)
```

```python
import asyncio
from bindvo import AsyncClient

async def directory():
    async with AsyncClient() as client:
        async for carrier in client.carriers.iterate():
            print(carrier["slug"])

asyncio.run(directory())
```

Pass query filters as keywords, path identifiers first and JSON bodies as dictionaries with the [API field names](https://bindvo.com/openapi.json). For example, `client.keys.create({"name": "Reporting", "scopes": ["audit:read"]}, idempotency_key=key)`. Store any returned secret immediately. Responses are dictionaries with `requestId` when available. Use `leads.iterate_orders()`, `leads.iterate_disputes()` and `webhooks.iterate_deliveries(id)` for nested lists.

Both clients pin `api_version="2026-12-28"`, use a 15-second HTTPX timeout and retry transient errors twice with jitter and Retry-After. Configure `timeout`, `max_retries`, `workspace_id` or a trusted `base_url` at construction. Writes reuse one generated key across attempts. Save your own key for retries across processes. Catch `bindvo.BindvoError` and inspect `status`, `code`, `request_id`, `retryable` and `agent_hint`.

Call `bindvo.verify_webhook_signature(raw_bytes, signature_header, secret, previous_secret=None, tolerance_seconds=300)` before parsing the body. Reject false results and deduplicate event IDs. See the [API reference](https://bindvo.com/docs).

From this directory run `python -m pip install -e . pytest build`, `python -m pytest` and `python -m build`.
