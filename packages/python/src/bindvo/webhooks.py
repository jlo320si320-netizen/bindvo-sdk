import hmac
import math
import re
import time
from typing import Optional, Union


def verify_webhook_signature(
    payload: Union[str, bytes],
    signature_header: Optional[str],
    secret: str,
    previous_secret: Optional[str] = None,
    tolerance_seconds: float = 300,
) -> bool:
    """Check the original body before decoding JSON, including during rotation."""
    if (
        not secret
        or not signature_header
        or not re.fullmatch(r"t=[0-9]{1,16}(?:,v1=[0-9a-f]{64})+", signature_header)
    ):
        return False
    stamp, *signatures = signature_header.split(",")
    timestamp = int(stamp[2:])
    if (
        not math.isfinite(tolerance_seconds)
        or abs(int(time.time()) - timestamp) > tolerance_seconds
    ):
        return False
    raw = payload.encode() if isinstance(payload, str) else payload
    message = f"{timestamp}.".encode() + raw
    valid = False
    for key in (secret, previous_secret):
        if key:
            expected = hmac.digest(key.encode(), message, "sha256").hex()
            for signature in signatures:
                valid |= hmac.compare_digest(expected, signature[3:])
    return valid
