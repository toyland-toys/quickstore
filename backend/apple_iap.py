"""Verifying Apple's signed JWS payloads: StoreKit2 transactions the app
submits directly, and App Store Server Notifications V2 sent to our webhook.

Both are the same shape -- a JWS compact string, signed by Apple with the
certificate chain included in its own header (x5c) -- so one verifier covers
both call sites.

This verifies the signature and the certificate chain up to Apple's own root,
which is enough to trust that Apple signed the payload. It does NOT call
Apple's servers. For production use, cross-check this against Apple's
official app-store-server-library (https://github.com/apple/app-store-server-library)
before relying on it for real money -- this is a from-scratch implementation
of the same verification Apple's library does, written without access to
Apple's sandbox to test against, so treat it as a reviewed starting point,
not a drop-in replacement for their own SDK.
"""

from __future__ import annotations

import base64
import json
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List

from cryptography import x509
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.backends import default_backend
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.padding import PKCS1v15
from cryptography.hazmat.primitives.hashes import SHA256

import config

# Apple's G3 root CA signs the intermediate cert in every StoreKit x5c chain,
# and is the trust anchor every verification below checks up to. It is NOT
# embedded here: download it yourself, directly from Apple, rather than
# trusting a copy pasted into source code --
#   curl -o AppleRootCA-G3.cer https://www.apple.com/certificateauthority/AppleRootCA-G3.cer
#   openssl x509 -inform der -in AppleRootCA-G3.cer -out AppleRootCA-G3.pem
# then point APPLE_ROOT_CA_PATH at the resulting .pem file. See SUBSCRIPTIONS.md.


@lru_cache(maxsize=1)
def _load_root_ca() -> x509.Certificate:
    path = config.APPLE_ROOT_CA_PATH
    if not path:
        raise ValueError(
            "APPLE_ROOT_CA_PATH is not set. Download Apple's G3 root CA yourself "
            "(see the comment at the top of apple_iap.py) and point this at the PEM file."
        )
    pem_bytes = Path(path).read_bytes()
    return x509.load_pem_x509_certificate(pem_bytes, default_backend())


def _b64url_decode(segment: str) -> bytes:
    padded = segment + "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(padded.encode())


def _load_x5c_chain(x5c: List[str]) -> List[x509.Certificate]:
    return [x509.load_der_x509_certificate(base64.b64decode(cert_b64), default_backend()) for cert_b64 in x5c]


def _verify_chain(chain: List[x509.Certificate]) -> None:
    """Each cert in the chain must be signed by the next; the last must be
    signed by Apple's own root."""
    full_chain = chain + [_load_root_ca()]
    for cert, issuer in zip(full_chain, full_chain[1:]):
        public_key = issuer.public_key()
        signature_hash = cert.signature_hash_algorithm
        if isinstance(public_key, ec.EllipticCurvePublicKey):
            public_key.verify(cert.signature, cert.tbs_certificate_bytes, ec.ECDSA(signature_hash))
        else:
            public_key.verify(cert.signature, cert.tbs_certificate_bytes, PKCS1v15(), signature_hash)


def decode_and_verify(signed_payload: str) -> Dict[str, Any]:
    """Verify a JWS from Apple (a transaction, a renewal info blob, or a whole
    App Store Server Notification V2 envelope) and return its decoded payload.

    Raises ValueError on any verification failure -- caller should treat that
    as "reject this, do not trust it."
    """
    try:
        header_b64, payload_b64, signature_b64 = signed_payload.split(".")
    except ValueError:
        raise ValueError("Not a compact JWS (expected header.payload.signature)")

    header = json.loads(_b64url_decode(header_b64))
    x5c = header.get("x5c")
    if not x5c:
        raise ValueError("JWS header has no x5c certificate chain")

    chain = _load_x5c_chain(x5c)
    try:
        _verify_chain(chain)
    except InvalidSignature as exc:
        raise ValueError("Certificate chain does not verify up to Apple's root CA") from exc

    leaf_public_key = chain[0].public_key()
    signing_input = f"{header_b64}.{payload_b64}".encode()
    signature = _b64url_decode(signature_b64)
    alg = header.get("alg", "")
    try:
        if alg == "ES256":
            # JWS ES256 signatures are raw (r||s), not DER -- re-encode for `cryptography`.
            r = int.from_bytes(signature[:32], "big")
            s = int.from_bytes(signature[32:], "big")
            from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature

            leaf_public_key.verify(encode_dss_signature(r, s), signing_input, ec.ECDSA(SHA256()))
        else:
            raise ValueError(f"Unsupported JWS algorithm: {alg}")
    except InvalidSignature as exc:
        raise ValueError("JWS signature does not verify against its own leaf certificate") from exc

    return json.loads(_b64url_decode(payload_b64))


def extract_transaction_info(decoded_transaction: Dict[str, Any]) -> Dict[str, Any]:
    """Pull the fields we actually store out of a decoded JWSTransaction payload."""
    bundle_id = decoded_transaction.get("bundleId")
    if config.APPLE_BUNDLE_ID and bundle_id != config.APPLE_BUNDLE_ID:
        raise ValueError(f"Transaction bundleId {bundle_id!r} does not match this app")
    expires_ms = decoded_transaction.get("expiresDate")
    return {
        "product_id": decoded_transaction.get("productId"),
        "original_transaction_id": decoded_transaction.get("originalTransactionId"),
        "transaction_id": decoded_transaction.get("transactionId"),
        "expires_at_ms": expires_ms,
        "revocation_date_ms": decoded_transaction.get("revocationDate"),
    }
