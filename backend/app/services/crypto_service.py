"""Cryptographic helpers for OAuth refresh token encryption and state/session hashing.

Uses Fernet (AES-128-CBC + HMAC-SHA256 authenticated encryption) from `cryptography`.
Never logs or returns plaintext secrets or keys.
"""

import hashlib
import secrets

from cryptography.fernet import Fernet, InvalidToken

from app.config import get_settings


class CryptoConfigError(Exception):
    """Raised when TOKEN_ENCRYPTION_KEY is missing or malformed."""


def _get_fernet() -> Fernet:
    raw_key = get_settings().token_encryption_key.strip()
    if not raw_key:
        raise CryptoConfigError(
            "TOKEN_ENCRYPTION_KEY is not configured in backend/.env. "
            "Generate a Fernet key and add it to backend/.env before connecting YouTube."
        )
    try:
        return Fernet(raw_key.encode("utf-8"))
    except (ValueError, TypeError) as exc:
        raise CryptoConfigError(
            "TOKEN_ENCRYPTION_KEY is not a valid Fernet key. "
            "Generate one with Fernet.generate_key()."
        ) from exc


def encrypt_secret(plaintext: str) -> str:
    """Encrypt a sensitive string (e.g. refresh token or PKCE verifier)."""
    if not plaintext:
        raise ValueError("Cannot encrypt an empty secret.")
    return _get_fernet().encrypt(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_secret(ciphertext: str) -> str:
    """Decrypt a Fernet-encrypted string."""
    if not ciphertext:
        raise ValueError("Cannot decrypt an empty value.")
    try:
        return _get_fernet().decrypt(ciphertext.encode("utf-8")).decode("utf-8")
    except InvalidToken as exc:
        raise CryptoConfigError(
            "Stored credential could not be decrypted with the current TOKEN_ENCRYPTION_KEY."
        ) from exc


def hash_opaque_token(raw_token: str) -> str:
    """Hash opaque session/state tokens with SHA-256 before storing in SQLite."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_opaque_token(num_bytes: int = 32) -> str:
    return secrets.token_urlsafe(num_bytes)
