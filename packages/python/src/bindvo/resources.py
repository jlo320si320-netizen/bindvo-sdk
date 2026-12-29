from __future__ import annotations

from typing import Any, Sequence, Callable, Generic, TypeVar

Result = TypeVar("Result")
Pages = TypeVar("Pages")
Data = dict[str, Any]

OPERATIONS = {
    "listCarriers": ("GET", "/api/v1/carriers"),
    "requestCarrierQuote": ("POST", "/api/v1/carriers/{slug}/quote"),
    "submitCredentials": ("POST", "/api/v1/credentials/verify"),
    "getCredentialVerificationStatus": ("GET", "/api/v1/credentials/verify"),
    "getProfile": ("GET", "/api/v1/profile"),
    "listContractRequests": ("GET", "/api/v1/contracts"),
    "createContractRequest": ("POST", "/api/v1/contracts"),
    "getFeeLedger": ("GET", "/api/v1/ledger"),
    "listVerifiedLeads": ("GET", "/api/v1/leads"),
    "verifyLeadCandidate": ("POST", "/api/v1/leads/verify"),
    "createLeadOrder": ("POST", "/api/v1/leads/orders"),
    "listLeadOrders": ("GET", "/api/v1/leads/orders"),
    "createLeadDispute": ("POST", "/api/v1/leads/disputes"),
    "listLeadDisputes": ("GET", "/api/v1/leads/disputes"),
    "getPartnerSession": ("GET", "/api/v1/auth/session"),
    "startPartnerSession": ("POST", "/api/v1/auth/session"),
    "endPartnerSession": ("DELETE", "/api/v1/auth/session"),
    "recoverPartnerAccount": ("POST", "/api/v1/auth/recover"),
    "getWorkspace": ("GET", "/api/v1/portal/workspace"),
    "updateWorkspace": ("PATCH", "/api/v1/portal/workspace"),
    "listConnections": ("GET", "/api/v1/portal/network"),
    "createConnection": ("POST", "/api/v1/portal/network"),
    "updateConnection": ("PATCH", "/api/v1/portal/network"),
    "removeConnection": ("DELETE", "/api/v1/portal/network"),
    "listMembers": ("GET", "/api/v1/portal/team"),
    "addMember": ("POST", "/api/v1/portal/team"),
    "updateMember": ("PATCH", "/api/v1/portal/team"),
    "removeMember": ("DELETE", "/api/v1/portal/team"),
    "removeRule": ("DELETE", "/api/v1/portal/leads/packets"),
    "listPackets": ("GET", "/api/v1/portal/leads/packets"),
    "managePackets": ("POST", "/api/v1/portal/leads/packets"),
    "listTransactions": ("GET", "/api/v1/portal/transactions"),
    "recordTransaction": ("POST", "/api/v1/portal/transactions"),
    "submitCoverageRequest": ("POST", "/api/v1/leads/intake"),
    "receiveStripeEvent": ("POST", "/api/v1/webhooks/stripe"),
    "requestContractBySlug": ("POST", "/api/v1/carriers/{slug}/contract"),
    "health": ("GET", "/api/v1/health"),
    "healthHead": ("HEAD", "/api/v1/health"),
    "whiteLabelStatus": ("GET", "/api/v1/white-label"),
    "listKeys": ("GET", "/api/v1/keys"),
    "createKey": ("POST", "/api/v1/keys"),
    "rotateKey": ("POST", "/api/v1/keys/{id}/rotate"),
    "revokeKey": ("DELETE", "/api/v1/keys/{id}"),
    "listAuditLogs": ("GET", "/api/v1/audit-logs"),
    "deleteConnection": ("DELETE", "/api/v1/portal/network/{id}"),
    "listWebhooks": ("GET", "/api/v1/webhooks"),
    "createWebhook": ("POST", "/api/v1/webhooks"),
    "getWebhook": ("GET", "/api/v1/webhooks/{id}"),
    "updateWebhook": ("PATCH", "/api/v1/webhooks/{id}"),
    "deleteWebhook": ("DELETE", "/api/v1/webhooks/{id}"),
    "rotateWebhookSecret": ("POST", "/api/v1/webhooks/{id}/rotate-secret"),
    "testWebhook": ("POST", "/api/v1/webhooks/{id}/test"),
    "listDeliveries": ("GET", "/api/v1/webhooks/{id}/deliveries"),
    "redeliver": ("POST", "/api/v1/webhooks/{id}/deliveries/{deliveryId}/redeliver"),
    "dispatchWebhooks": ("POST", "/api/v1/internal/webhooks/dispatch"),
}


class Resource(Generic[Result, Pages]):
    def __init__(self, request: Callable[..., Result], iterate: Callable[..., Pages]):
        self._request = request
        self._iterate = iterate


class Health(Resource[Result, Pages]):
    def get(self) -> Result:
        return self._request("health")

    def head(self) -> Result:
        return self._request("healthHead")


class Keys(Resource[Result, Pages]):
    def list(self, **query: Any) -> Result:
        return self._request("listKeys", query=query)

    def iterate(self, **query: Any) -> Pages:
        return self._iterate("keys", "listKeys", query=query)

    def create(self, body: Data, *, idempotency_key: str | None = None) -> Result:
        return self._request("createKey", body=body, idempotency_key=idempotency_key)

    def rotate(
        self, id: str, body: Data | None = None, *, idempotency_key: str | None = None
    ) -> Result:
        return self._request(
            "rotateKey", id, body=body or {}, idempotency_key=idempotency_key
        )

    def revoke(self, id: str, *, idempotency_key: str | None = None) -> Result:
        return self._request("revokeKey", id, idempotency_key=idempotency_key)


class Webhooks(Resource[Result, Pages]):
    def list(self, **query: Any) -> Result:
        return self._request("listWebhooks", query=query)

    def iterate(self, **query: Any) -> Pages:
        return self._iterate("webhooks", "listWebhooks", query=query)

    def create(self, body: Data, *, idempotency_key: str | None = None) -> Result:
        return self._request(
            "createWebhook", body=body, idempotency_key=idempotency_key
        )

    def get(self, id: str) -> Result:
        return self._request("getWebhook", id)

    def update(
        self, id: str, body: Data, *, idempotency_key: str | None = None
    ) -> Result:
        return self._request(
            "updateWebhook", id, body=body, idempotency_key=idempotency_key
        )

    def delete(self, id: str, *, idempotency_key: str | None = None) -> Result:
        return self._request("deleteWebhook", id, idempotency_key=idempotency_key)

    def rotate_secret(
        self, id: str, body: Data | None = None, *, idempotency_key: str | None = None
    ) -> Result:
        return self._request(
            "rotateWebhookSecret", id, body=body or {}, idempotency_key=idempotency_key
        )

    def test(self, id: str, *, idempotency_key: str | None = None) -> Result:
        return self._request("testWebhook", id, idempotency_key=idempotency_key)

    def deliveries(self, id: str, **query: Any) -> Result:
        return self._request("listDeliveries", id, query=query)

    def iterate_deliveries(self, id: str, **query: Any) -> Pages:
        return self._iterate("deliveries", "listDeliveries", id, query=query)

    def redeliver(
        self, id: str, delivery_id: str, *, idempotency_key: str | None = None
    ) -> Result:
        return self._request(
            "redeliver", id, delivery_id, idempotency_key=idempotency_key
        )


class AuditLogs(Resource[Result, Pages]):
    def list(self, **query: Any) -> Result:
        return self._request("listAuditLogs", query=query)

    def iterate(self, **query: Any) -> Pages:
        return self._iterate("entries", "listAuditLogs", query=query)


class Workspace(Resource[Result, Pages]):
    def get(self) -> Result:
        return self._request("getWorkspace")

    def update(self, body: Data, *, idempotency_key: str | None = None) -> Result:
        return self._request(
            "updateWorkspace", body=body, idempotency_key=idempotency_key
        )


class Network(Resource[Result, Pages]):
    def list(self, **query: Any) -> Result:
        return self._request("listConnections", query=query)

    def iterate(self, **query: Any) -> Pages:
        return self._iterate("connections", "listConnections", query=query)

    def create(self, body: Data, *, idempotency_key: str | None = None) -> Result:
        return self._request(
            "createConnection", body=body, idempotency_key=idempotency_key
        )

    def update(self, body: Data, *, idempotency_key: str | None = None) -> Result:
        return self._request(
            "updateConnection", body=body, idempotency_key=idempotency_key
        )

    def delete(self, id: str, *, idempotency_key: str | None = None) -> Result:
        return self._request("deleteConnection", id, idempotency_key=idempotency_key)

    def remove(self, id: str, *, idempotency_key: str | None = None) -> Result:
        return self._request(
            "removeConnection", query={"id": id}, idempotency_key=idempotency_key
        )


class Carriers(Resource[Result, Pages]):
    def list(self, **query: Any) -> Result:
        return self._request("listCarriers", query=query)

    def iterate(self, **query: Any) -> Pages:
        return self._iterate("carriers", "listCarriers", query=query)

    def quote(
        self, slug: str, body: Data | None = None, *, idempotency_key: str | None = None
    ) -> Result:
        return self._request(
            "requestCarrierQuote",
            slug,
            body=body or {},
            idempotency_key=idempotency_key,
        )

    def contract(
        self, slug: str, body: Data, *, idempotency_key: str | None = None
    ) -> Result:
        return self._request(
            "requestContractBySlug", slug, body=body, idempotency_key=idempotency_key
        )


class Credentials(Resource[Result, Pages]):
    def get(self) -> Result:
        return self._request("getCredentialVerificationStatus")

    def verify(self, body: Data, *, idempotency_key: str | None = None) -> Result:
        return self._request(
            "submitCredentials", body=body, idempotency_key=idempotency_key
        )


class Contracts(Resource[Result, Pages]):
    def list(self, **query: Any) -> Result:
        return self._request("listContractRequests", query=query)

    def iterate(self, **query: Any) -> Pages:
        return self._iterate("contractRequests", "listContractRequests", query=query)

    def create(self, body: Data, *, idempotency_key: str | None = None) -> Result:
        return self._request(
            "createContractRequest", body=body, idempotency_key=idempotency_key
        )


class Leads(Resource[Result, Pages]):
    def list(self, **query: Any) -> Result:
        return self._request("listVerifiedLeads", query=query)

    def iterate(self, **query: Any) -> Pages:
        return self._iterate("leads", "listVerifiedLeads", query=query)

    def verify(self, body: Data, *, idempotency_key: str | None = None) -> Result:
        return self._request(
            "verifyLeadCandidate", body=body, idempotency_key=idempotency_key
        )

    def intake(self, body: Data, *, idempotency_key: str | None = None) -> Result:
        return self._request(
            "submitCoverageRequest", body=body, idempotency_key=idempotency_key
        )

    def orders(self, **query: Any) -> Result:
        return self._request("listLeadOrders", query=query)

    def iterate_orders(self, **query: Any) -> Pages:
        return self._iterate("orders", "listLeadOrders", query=query)

    def create_order(self, body: Data, *, idempotency_key: str | None = None) -> Result:
        return self._request(
            "createLeadOrder", body=body, idempotency_key=idempotency_key
        )

    def disputes(self, **query: Any) -> Result:
        return self._request("listLeadDisputes", query=query)

    def iterate_disputes(self, **query: Any) -> Pages:
        return self._iterate("disputes", "listLeadDisputes", query=query)

    def create_dispute(
        self, body: Data, *, idempotency_key: str | None = None
    ) -> Result:
        return self._request(
            "createLeadDispute", body=body, idempotency_key=idempotency_key
        )

    purchase_packet = create_order

    def quote_packet(
        self, lead_ids: Sequence[str], *, idempotency_key: str | None = None
    ) -> Result:
        return self._request(
            "managePackets",
            body={
                "action": "assemble",
                "packetSize": len(lead_ids),
                "leadIds": lead_ids,
            },
            idempotency_key=idempotency_key,
        )


class Packets(Resource[Result, Pages]):
    def list(self, **query: Any) -> Result:
        return self._request("listPackets", query=query)

    def create(self, body: Data, *, idempotency_key: str | None = None) -> Result:
        return self._request(
            "managePackets", body=body, idempotency_key=idempotency_key
        )

    def delete(self, id: str, *, idempotency_key: str | None = None) -> Result:
        return self._request(
            "removeRule", query={"id": id}, idempotency_key=idempotency_key
        )


class Transactions(Resource[Result, Pages]):
    def list(self, **query: Any) -> Result:
        return self._request("listTransactions", query=query)

    def iterate(self, **query: Any) -> Pages:
        return self._iterate("transactions", "listTransactions", query=query)

    def create(self, body: Data, *, idempotency_key: str | None = None) -> Result:
        return self._request(
            "recordTransaction", body=body, idempotency_key=idempotency_key
        )


class Ledger(Resource[Result, Pages]):
    def list(self, **query: Any) -> Result:
        return self._request("getFeeLedger", query=query)

    def iterate(self, **query: Any) -> Pages:
        return self._iterate("ledgerEntries", "getFeeLedger", query=query)


class Team(Resource[Result, Pages]):
    def list(self, **query: Any) -> Result:
        return self._request("listMembers", query=query)

    def iterate(self, **query: Any) -> Pages:
        return self._iterate("members", "listMembers", query=query)

    def add(self, body: Data, *, idempotency_key: str | None = None) -> Result:
        return self._request("addMember", body=body, idempotency_key=idempotency_key)

    def update(self, body: Data, *, idempotency_key: str | None = None) -> Result:
        return self._request("updateMember", body=body, idempotency_key=idempotency_key)

    def remove(self, id: str, *, idempotency_key: str | None = None) -> Result:
        return self._request(
            "removeMember", query={"id": id}, idempotency_key=idempotency_key
        )


class Profile(Resource[Result, Pages]):
    def get(self) -> Result:
        return self._request("getProfile")


class WhiteLabel(Resource[Result, Pages]):
    def get(self) -> Result:
        return self._request("whiteLabelStatus")


class Auth(Resource[Result, Pages]):
    def get_session(self) -> Result:
        return self._request("getPartnerSession")

    def create_session(
        self, body: Data, *, idempotency_key: str | None = None
    ) -> Result:
        return self._request(
            "startPartnerSession", body=body, idempotency_key=idempotency_key
        )

    def delete_session(self, *, idempotency_key: str | None = None) -> Result:
        return self._request("endPartnerSession", idempotency_key=idempotency_key)

    def recover(
        self, body: Data | None = None, *, idempotency_key: str | None = None
    ) -> Result:
        return self._request(
            "recoverPartnerAccount", body=body or {}, idempotency_key=idempotency_key
        )


class Resources(Generic[Result, Pages]):
    def __init__(self, request: Callable[..., Result], iterate: Callable[..., Pages]):
        self.health = Health(request, iterate)
        self.keys = Keys(request, iterate)
        self.webhooks = Webhooks(request, iterate)
        self.audit_logs = AuditLogs(request, iterate)
        self.workspace = Workspace(request, iterate)
        self.network = Network(request, iterate)
        self.carriers = Carriers(request, iterate)
        self.credentials = Credentials(request, iterate)
        self.contracts = Contracts(request, iterate)
        self.leads = Leads(request, iterate)
        self.packets = Packets(request, iterate)
        self.transactions = Transactions(request, iterate)
        self.ledger = Ledger(request, iterate)
        self.team = Team(request, iterate)
        self.profile = Profile(request, iterate)
        self.white_label = WhiteLabel(request, iterate)
        self.auth = Auth(request, iterate)
