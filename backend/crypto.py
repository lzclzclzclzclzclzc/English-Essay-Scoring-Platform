"""Symmetric secret encryption and session token hashing using Python standard library only."""

from __future__ import annotations

import hashlib
import hmac
import os
import secrets

from backend import config

ENC_PREFIX = "enc1$"

_KEY_CACHE: dict[tuple[str, str], bytes] = {}


def _get_master_key() -> bytes:
    """Return the 32-byte master key from ESSAY_SECRET_KEY or DATA_DIR/.secret.key."""
    env_key = os.environ.get("ESSAY_SECRET_KEY", "").strip()
    cache_key = (env_key, str(config.DATA_DIR))
    cached = _KEY_CACHE.get(cache_key)
    if cached is not None:
        return cached

    if env_key:
        master = hashlib.sha256(env_key.encode("utf-8")).digest()
        _KEY_CACHE[cache_key] = master
        return master

    config.ensure_data_dirs()
    key_file = config.DATA_DIR / ".secret.key"
    if key_file.exists():
        master = bytes.fromhex(key_file.read_text(encoding="utf-8").strip())
    else:
        master = secrets.token_bytes(32)
        try:
            fd = os.open(key_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            try:
                os.write(fd, master.hex().encode("ascii"))
            finally:
                os.close(fd)
        except FileExistsError:
            master = bytes.fromhex(key_file.read_text(encoding="utf-8").strip())

    _KEY_CACHE[cache_key] = master
    return master


def _derive_keys() -> tuple[bytes, bytes]:
    """Derive separate encryption and MAC keys from the master key."""
    master = _get_master_key()
    enc_key = hmac.new(master, b"enc", hashlib.sha256).digest()
    mac_key = hmac.new(master, b"mac", hashlib.sha256).digest()
    return enc_key, mac_key


def _keystream(enc_key: bytes, nonce: bytes, length: int) -> bytes:
    """Generate a CTR-mode keystream using SHA-256."""
    if length <= 0:
        return b""
    chunks: list[bytes] = []
    generated = 0
    counter = 0
    while generated < length:
        block = hashlib.sha256(enc_key + nonce + counter.to_bytes(4, "big")).digest()
        chunks.append(block)
        generated += len(block)
        counter += 1
    return b"".join(chunks)[:length]


def encrypt_secret(plaintext: str) -> str:
    """Encrypt a secret string using Encrypt-then-MAC (SHA-256 CTR + HMAC-SHA256)."""
    if not plaintext:
        return ""
    if plaintext.startswith(ENC_PREFIX):
        return plaintext

    enc_key, mac_key = _derive_keys()
    nonce = secrets.token_bytes(16)
    raw = plaintext.encode("utf-8")
    ks = _keystream(enc_key, nonce, len(raw))
    ct = bytes(a ^ b for a, b in zip(raw, ks))
    mac = hmac.new(mac_key, b"enc1" + nonce + ct, hashlib.sha256).digest()
    return f"{ENC_PREFIX}{nonce.hex()}${ct.hex()}${mac.hex()}"


def decrypt_secret(stored: str | None) -> str:
    """Decrypt a stored secret, passing through legacy plaintext values unchanged."""
    if not stored:
        return ""
    if not stored.startswith(ENC_PREFIX):
        return stored

    parts = stored.split("$")
    if len(parts) != 4 or parts[0] != "enc1":
        raise ValueError("Invalid secret ciphertext or key")

    try:
        nonce = bytes.fromhex(parts[1])
        ct = bytes.fromhex(parts[2])
        mac = bytes.fromhex(parts[3])
    except ValueError as exc:
        raise ValueError("Invalid secret ciphertext or key") from exc

    if len(nonce) != 16 or len(mac) != 32:
        raise ValueError("Invalid secret ciphertext or key")

    enc_key, mac_key = _derive_keys()
    expected_mac = hmac.new(mac_key, b"enc1" + nonce + ct, hashlib.sha256).digest()
    if not hmac.compare_digest(expected_mac, mac):
        raise ValueError("Invalid secret ciphertext or key")

    ks = _keystream(enc_key, nonce, len(ct))
    raw = bytes(a ^ b for a, b in zip(ct, ks))
    return raw.decode("utf-8")


def hash_session_token(token: str) -> str:
    """Return the SHA-256 hex digest of a session token for database storage."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()
