from typing import Any, Optional


class BindvoError(Exception):
    def __init__(self, message: str, status: int, code: str, **data: Any):
        super().__init__(message)
        self.message = message
        self.status = status
        self.code = code
        self.type: str = data.get("type", "api_error")
        self.request_id: Optional[str] = data.get("requestId")
        self.agent_hint: str = data.get(
            "agentHint", "Check the HTTP status and request ID."
        )
        self.retryable: bool = data.get(
            "retryable",
            code == "idempotency_key_in_use"
            or isinstance(
                self, (RateLimitError, ServiceUnavailableError, NetworkError)
            ),
        )
        self.retry_after_seconds: Optional[float] = data.get("retryAfterSeconds")
        self.field_errors: Optional[dict[str, str]] = data.get("fieldErrors")
        self.param: Optional[str] = data.get("param")
        self.required_scope: Optional[str] = data.get("requiredScope")
        self.doc_url: Optional[str] = data.get("docUrl")


class AuthenticationError(BindvoError):
    pass


class PermissionError(BindvoError):
    pass


class RateLimitError(BindvoError):
    pass


class ValidationError(BindvoError):
    pass


class NotFoundError(BindvoError):
    pass


class ConflictError(BindvoError):
    pass


class ServiceUnavailableError(BindvoError):
    pass


class NetworkError(BindvoError):
    pass


ERRORS: dict[object, type[BindvoError]] = {
    key: cls
    for cls, keys in [
        (AuthenticationError, (401, "authentication_required", "invalid_api_key")),
        (
            PermissionError,
            (403, "permission_denied", "insufficient_scope", "not_enabled_for_plan"),
        ),
        (RateLimitError, (429, "rate_limited")),
        (
            ValidationError,
            (
                400,
                405,
                413,
                415,
                422,
                "invalid_request",
                "invalid_api_version",
                "validation_failed",
                "method_not_allowed",
                "payload_too_large",
                "unsupported_media_type",
            ),
        ),
        (NotFoundError, (404, "resource_not_found")),
        (
            ConflictError,
            (409, "conflict", "idempotency_key_reused", "idempotency_key_in_use"),
        ),
        (
            ServiceUnavailableError,
            (502, 503, 504, "upstream_unavailable", "service_unavailable", "timeout"),
        ),
        (BindvoError, ("internal_error",)),
    ]
    for key in keys
}
