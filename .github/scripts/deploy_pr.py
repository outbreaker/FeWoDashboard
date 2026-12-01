#!/usr/bin/env python3
"""Content-aware PR deployment over explicit, certificate-verified FTPS."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import ftplib
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import ssl
import sys
import time
from urllib.parse import urlsplit
from uuid import uuid4


MANIFEST = "fewodashboard-config.php.deploy-manifest.json"
CONFIG = "fewodashboard-config.php"
MAX_MANIFEST_BYTES = 8 * 1024 * 1024
WORKERS = 3


class ReusingFTP_TLS(ftplib.FTP_TLS):
    def ntransfercmd(self, command, rest=None):
        connection, size = ftplib.FTP.ntransfercmd(self, command, rest)
        if self._prot_p:
            try:
                connection = self.context.wrap_socket(
                    connection, server_hostname=self.host, session=self.sock.session
                )
            except Exception:
                connection.close()
                raise
        return connection, size


def safe_path(value):
    if not isinstance(value, str) or not value or value.startswith("/"):
        return False
    return (
        "\\" not in value
        and all(part not in ("", ".", "..") for part in value.split("/"))
        and all(char.isprintable() for char in value)
    )


def managed_path(value):
    return (
        safe_path(value)
        and value.split("/")[0] != "storage"
        and not value.split("/")[0].startswith("fewodashboard-config")
        and value != "index.html"
    )


def read_manifest(ftp, target):
    content = bytearray()

    def receive(block):
        if len(content) + len(block) > MAX_MANIFEST_BYTES:
            raise ValueError("Manifest too large")
        content.extend(block)

    try:
        ftp.retrbinary(f"RETR {target}/{MANIFEST}", receive)
    except ftplib.error_perm as error:
        if not str(error).startswith("550"):
            raise
        return {}
    except ValueError:
        # A capped transfer leaves the control channel unsynchronized: fail closed.
        raise ValueError("Remote manifest exceeds limit") from None
    try:
        document = json.loads(content)
        if document["version"] != 1 or document["complete"] is not True:
            return {}
        files = document["files"]
        if not isinstance(files, dict) or any(
            not managed_path(path)
            or not isinstance(digest, str)
            or not re.fullmatch(r"[0-9a-f]{64}", digest)
            for path, digest in files.items()
        ):
            return {}
        return files
    except (ValueError, KeyError, TypeError):
        return {}


def inventory(root):
    if not root.is_dir() or root.is_symlink():
        raise ValueError("Deployment root must be a regular directory")
    files = {}
    for path in sorted(root.rglob("*")):
        name = path.relative_to(root).as_posix()
        if path.is_symlink():
            raise ValueError("Symlinks are not deployable")
        if not path.is_file():
            continue
        if not safe_path(name):
            raise ValueError("Unsafe local deployment path")
        if managed_path(name):
            with path.open("rb") as source:
                files[name] = hashlib.file_digest(source, "sha256").hexdigest()
    if not (root / "index.html").is_file() or ".htaccess" not in files:
        raise ValueError("Deployment requires index.html and .htaccess")
    return files


def ensure_directory(ftp, path):
    try:
        ftp.mkd(path)
    except ftplib.error_perm:
        # Do not mistake a permission failure for an existing directory.
        ftp.cwd(path)


def atomic_upload(ftp, destination, source):
    staging = f"{destination}.{uuid4().hex}.tmp"
    ftp.storbinary(f"STOR {staging}", source, blocksize=64 * 1024)
    ftp.rename(staging, destination)


def publish_json(ftp, target, document):
    payload = json.dumps(document, sort_keys=True, separators=(",", ":")).encode()
    atomic_upload(ftp, f"{target}/{MANIFEST}", io.BytesIO(payload))


def deploy(root, config, target, connect, full=False, workers=WORKERS):
    started = time.monotonic()
    if type(workers) is not int or not 1 <= workers <= WORKERS:
        raise ValueError("Workers must be an integer from 1 to 3")
    if (
        not target.startswith("/")
        or (target != "/" and not safe_path(target[1:]))
    ):
        raise ValueError("Target must be a safe absolute FTP path")
    target = target.rstrip("/")
    files = inventory(root)
    if not config.is_file() or config.is_symlink():
        raise ValueError("Configuration must be a regular file")
    with connect() as ftp:
        for parent in reversed(PurePosixPath(target or "/").parents):
            if str(parent) != "/":
                ensure_directory(ftp, str(parent))
        if target:
            ensure_directory(ftp, target)
        baseline = read_manifest(ftp, target)
        changed = sorted(name for name, digest in files.items() if full or baseline.get(name) != digest)
        # Invalidate BEFORE any application overwrite. A failed B deployment must
        # not let a retry/rollback to A trust the old A hashes over partially B files.
        publish_json(ftp, target, {"version": 1, "complete": False})
        directories = {
            str(parent)
            for name in changed
            for parent in PurePosixPath(name).parents
            if str(parent) != "."
        }
        for directory in sorted(directories, key=lambda value: (value.count("/"), value)):
            ensure_directory(ftp, f"{target}/{directory}")
        # Install access rules before uploading private configuration or assets.
        if ".htaccess" in changed:
            with (root / ".htaccess").open("rb") as source:
                atomic_upload(ftp, f"{target}/.htaccess", source)

    pending = [name for name in changed if name != ".htaccess"]

    def upload_batch(batch):
        if not batch:
            return
        with connect() as ftp:
            for name in batch:
                with (root / name).open("rb") as source:
                    atomic_upload(ftp, f"{target}/{name}", source)

    with ThreadPoolExecutor(max_workers=workers) as pool:
        # One persistent connection per worker, never one TLS handshake per file.
        list(pool.map(upload_batch, [pending[index::workers] for index in range(workers)]))

    with connect() as ftp:
        with config.open("rb") as source:
            atomic_upload(ftp, f"{target}/{CONFIG}", source)
        with (root / "index.html").open("rb") as source:
            atomic_upload(ftp, f"{target}/index.html", source)
        publish_json(ftp, target, {"version": 1, "complete": True, "files": files})
    print(
        f"PR FTPS: {len(changed)} changed, {len(files) - len(changed)} unchanged; "
        f"configuration and index published; {time.monotonic() - started:.2f}s"
    )
    return changed


@contextmanager
def connection():
    host = urlsplit("//" + os.environ["FTP_HOST"])
    if not host.hostname or host.username or host.password or host.path or host.query or host.fragment:
        raise ValueError("FTP_HOST must be a hostname with optional port")
    ftp = ReusingFTP_TLS(context=ssl.create_default_context(), timeout=60)
    try:
        ftp.connect(host.hostname, host.port or 21)
        ftp.login(os.environ["FTP_USER"], os.environ["FTP_PASSWORD"])
        ftp.prot_p()
        yield ftp
    finally:
        ftp.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--target", required=True)
    parser.add_argument("--full", action="store_true", help="Ignore baseline for manual repair")
    parser.add_argument("--workers", type=int, choices=range(1, WORKERS + 1), default=WORKERS,
                        help="Parallel FTPS connections (default: 3; use 1 for limited hosts)")
    args = parser.parse_args()
    try:
        deploy(args.root, args.config, args.target, connection, args.full, args.workers)
    except Exception as error:
        # FTP responses and local filenames can contain secrets; never echo them.
        print(f"PR FTPS failed ({type(error).__name__}); baseline remains invalid if uploads started.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
