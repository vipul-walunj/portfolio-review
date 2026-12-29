"""Encrypted storage for client records, on this computer only.

Everything is sealed with AES-256-GCM under a key derived from the
wealth manager's password (scrypt). The password itself is never saved, and
there is no way to recover the data without it.
"""
import hashlib
import json
import os
import re
import secrets
import tempfile
import threading
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

CHECK = b"portfolio-review-vault"


class VaultError(Exception):
    """A problem the user can act on."""


class Vault:
    def __init__(self, folder):
        self.dir = Path(folder)
        self.key = None
        self.lock = threading.Lock()

    @property
    def meta(self):
        return self.dir / "vault.json"

    def exists(self):
        return self.meta.exists()

    @staticmethod
    def derive(password, salt):
        return hashlib.scrypt(password.encode(), salt=salt, n=2 ** 15, r=8, p=1, maxmem=64 * 2 ** 20, dklen=32)

    def unlock(self, password):
        if self.exists():
            meta = json.loads(self.meta.read_text())
            key = self.derive(password, bytes.fromhex(meta["salt"]))
            try:
                self._open(key, bytes.fromhex(meta["check"]))
            except InvalidTag:
                raise VaultError("That password is not right.")
            self.key = key
            return
        if len(password) < 8:
            raise VaultError("Choose a password of at least 8 characters.")
        salt = os.urandom(16)
        self.key = self.derive(password, salt)
        self.dir.mkdir(parents=True, exist_ok=True)
        self._write_file(self.meta, json.dumps({"salt": salt.hex(), "check": self._seal(CHECK).hex()}).encode())
        self.write("index", {"clients": []})

    def _seal(self, data):
        nonce = os.urandom(12)
        return nonce + AESGCM(self.key).encrypt(nonce, data, None)

    @staticmethod
    def _open(key, blob):
        return AESGCM(key).decrypt(blob[:12], blob[12:], None)

    @staticmethod
    def _write_file(path, data):
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp, path)

    def _path(self, name):
        if not re.fullmatch(r"index|review-[0-9a-f]{16}", name):
            raise VaultError("Unknown record.")
        return self.dir / f"{name}.enc"

    def read(self, name):
        if not self.key:
            raise VaultError("Locked")
        path = self._path(name)
        if not path.exists():
            raise VaultError("That record no longer exists.")
        return json.loads(self._open(self.key, path.read_bytes()))

    def write(self, name, obj):
        if not self.key:
            raise VaultError("Locked")
        self._write_file(self._path(name), self._seal(json.dumps(obj, ensure_ascii=False).encode()))

    def delete(self, name):
        path = self._path(name)
        if path.exists():
            path.unlink()

    @staticmethod
    def new_id():
        return secrets.token_hex(8)
