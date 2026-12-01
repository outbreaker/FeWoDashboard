"""Dependency-free regression tests and loopback explicit-FTPS integration."""

from contextlib import contextmanager
import ftplib
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import socket
import socketserver
import ssl
import subprocess
import tempfile
import threading
import time
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location(
    "deploy_pr", Path(__file__).resolve().parents[1] / ".github/scripts/deploy_pr.py"
)
deploy_pr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy_pr)


class Remote:
    def __init__(self):
        self.files = {}
        self.events = []
        self.fail = None
        self.fail_rename = None
        self.fail_complete_manifest = False
        self.barrier = None
        self.active = 0
        self.peak = 0
        self.lock = threading.Lock()

    @contextmanager
    def connect(self):
        with self.lock:
            self.active += 1
            self.peak = max(self.peak, self.active)
        try:
            yield self
        finally:
            with self.lock:
                self.active -= 1

    def mkd(self, path):
        self.events.append(("mkdir", path))

    def retrbinary(self, command, callback):
        path = command.removeprefix("RETR ")
        if path not in self.files:
            raise ftplib.error_perm("550 Missing")
        callback(self.files[path])

    def storbinary(self, command, source, blocksize=8192):
        path = command.removeprefix("STOR ")
        self.events.append(("store", path))
        if self.barrier and any(name in path for name in ("library.php", "same-size.php", "identical-abc123.js")):
            self.barrier.wait(timeout=10)
        if self.fail and self.fail in path:
            self.files[path] = b"partial"
            raise OSError("Injected upload failure")
        self.files[path] = source.read()

    def rename(self, source, destination):
        self.events.append(("rename", destination))
        if self.fail_rename == destination:
            raise OSError("Injected rename failure")
        if self.fail_complete_manifest and destination.endswith(deploy_pr.MANIFEST):
            if json.loads(self.files[source]).get("complete"):
                raise OSError("Injected final manifest failure")
        self.files[destination] = self.files.pop(source)


class DeploymentFixture:
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix=".ftps-test-", dir=Path.cwd())
        self.addCleanup(self.directory.cleanup)
        self.base = Path(self.directory.name)
        self.root = self.base / "public"
        self.root.mkdir()
        self.config = self.base / "private.php"
        self.config.write_bytes(b"private test configuration")
        for name, content in {
            ".htaccess": b"deny configuration access",
            "index.html": b"entry A",
            "api/vendor/library.php": b"vendor A",
            "assets/identical-abc123.js": b"asset A",
            "api/same-size.php": b"aaaa",
            "storage/user.txt": b"user data",
        }.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
        self.remote = Remote()
        self.target = "/preview/pr-139"
        self.manifest = f"{self.target}/{deploy_pr.MANIFEST}"

    def deploy(self, **kwargs):
        with patch("sys.stdout", new=io.StringIO()):
            return deploy_pr.deploy(self.root, self.config, self.target, self.remote.connect, **kwargs)


class DeploymentTests(DeploymentFixture, unittest.TestCase):
    def test_manifest_and_staging_names_match_existing_http_deny_rule(self):
        access_rules = (Path(__file__).resolve().parents[1] / "public/.htaccess").read_text()
        pattern = re.search(r'<FilesMatch "([^"]+)">\s*Require all denied', access_rules)[1]
        self.assertRegex(deploy_pr.MANIFEST, pattern)
        self.assertRegex(deploy_pr.MANIFEST + ".0123456789abcdef.tmp", pattern)

    def test_initial_followup_same_size_and_publish_order(self):
        self.remote.barrier = threading.Barrier(3)
        initial = self.deploy()
        self.remote.barrier = None
        self.assertEqual(len(initial), 4)
        self.assertNotIn(f"{self.target}/storage/user.txt", self.remote.files)
        self.assertEqual(self.remote.peak, 3)
        published = [path for event, path in self.remote.events if event == "rename"]
        self.assertEqual(published[0], self.manifest)  # invalid baseline first
        self.assertEqual(published[1], f"{self.target}/.htaccess")
        self.assertEqual(published[-3:], [
            f"{self.target}/{deploy_pr.CONFIG}", f"{self.target}/index.html", self.manifest
        ])
        self.assertEqual(json.loads(self.remote.files[self.manifest])["files"].keys(), set(initial))
        self.assertNotIn(b"private test configuration", self.remote.files[self.manifest])
        self.remote.events.clear()
        self.assertEqual(self.deploy(), [])
        self.assertEqual(len([event for event in self.remote.events if event[0] == "store"]), 4)
        changed = self.root / "api/same-size.php"
        changed.write_bytes(b"bbbb")
        self.assertEqual(self.deploy(), ["api/same-size.php"])
        self.assertEqual(self.remote.files[f"{self.target}/api/same-size.php"], b"bbbb")
        self.assertEqual(len(self.deploy(full=True)), 4)

    def test_failed_deployment_then_rollback_does_not_trust_old_hashes(self):
        self.deploy()
        original = self.remote.files[f"{self.target}/api/same-size.php"]
        (self.root / "api/same-size.php").write_bytes(b"bbbb")
        (self.root / "index.html").write_bytes(b"entry B")
        self.remote.fail_rename = f"{self.target}/index.html"
        with self.assertRaises(OSError):
            self.deploy()
        self.assertEqual(self.remote.files[f"{self.target}/api/same-size.php"], b"bbbb")
        self.assertFalse(json.loads(self.remote.files[self.manifest])["complete"])
        self.assertEqual(self.remote.files[f"{self.target}/index.html"], b"entry A")
        self.remote.fail_rename = None
        (self.root / "api/same-size.php").write_bytes(original)
        (self.root / "index.html").write_bytes(b"entry A")
        self.assertEqual(len(self.deploy()), 4)
        self.assertEqual(self.remote.files[f"{self.target}/api/same-size.php"], original)

    def test_failure_during_assets_or_after_index_requires_full_retry(self):
        for fail in ("api/vendor/library.php", "final-manifest"):
            with self.subTest(fail=fail):
                self.remote = Remote()
                self.deploy()
                (self.root / "index.html").write_bytes(b"new entry")
                self.remote.files[self.manifest] = b"missing or invalid"
                self.remote.fail = fail if fail != "final-manifest" else None
                self.remote.fail_complete_manifest = fail == "final-manifest"
                with self.assertRaises(OSError):
                    self.deploy()
                self.assertFalse(json.loads(self.remote.files[self.manifest])["complete"])
                if fail == "final-manifest":
                    self.assertEqual(self.remote.files[f"{self.target}/index.html"], b"new entry")
                else:
                    self.assertEqual(self.remote.files[f"{self.target}/index.html"], b"entry A")
                self.remote.fail = None
                self.remote.fail_complete_manifest = False
                self.assertEqual(len(self.deploy()), 4)

    def test_untrusted_manifests_never_supply_upload_paths(self):
        for document in (
            b"not json", b"[]", b'{"version":1,"complete":false}',
            json.dumps({"version": 1, "complete": True, "files": {"../../outside": "a" * 64}}).encode(),
            json.dumps({"version": 1, "complete": True, "files": {"evil\r\nDELE /": "a" * 64}}).encode(),
            json.dumps({"version": 1, "complete": True, "files": {"/absolute": "a" * 64}}).encode(),
            json.dumps({"version": 1, "complete": True, "files": {"api/a": "not-a-hash"}}).encode(),
        ):
            with self.subTest(document=document):
                self.remote.files[self.manifest] = document
                self.assertEqual(len(self.deploy()), 4)
                self.assertTrue(all(path.startswith(self.target + "/") for path in self.remote.files))

    def test_paths_and_symlinks_rejected_before_writes(self):
        for target in (".", "/preview/../outside", "/preview\r\nDELE /", "/preview\\outside"):
            with self.assertRaises(ValueError):
                deploy_pr.deploy(self.root, self.config, target, self.remote.connect)
        (self.root / "link").symlink_to(self.config)
        with self.assertRaises(ValueError):
            self.deploy()
        self.assertEqual(self.remote.events, [])

    def test_worker_bounds_and_serial_fallback(self):
        for workers in (0, 4, -1, "1", True):
            with self.subTest(workers=workers), self.assertRaises(ValueError):
                self.deploy(workers=workers)
        self.assertEqual(self.remote.events, [])
        self.assertEqual(len(self.deploy(workers=1)), 4)
        self.assertEqual(self.remote.peak, 1)
        for workers in ("0", "4", "-1", "invalid"):
            result = subprocess.run([
                "python3", "-B", str(Path(deploy_pr.__file__)), "--root", str(self.root),
                "--config", str(self.config), "--target", self.target, "--workers", workers,
            ], capture_output=True, text=True)
            self.assertEqual(result.returncode, 2)
            self.assertIn("--workers", result.stderr)

    def test_capped_manifest_and_invalidation_failure_prevent_application_writes(self):
        self.remote.files[self.manifest] = b"x" * (deploy_pr.MAX_MANIFEST_BYTES + 1)
        with self.assertRaises(ValueError):
            self.deploy()
        self.assertFalse(self.remote.events[-1][0] == "store")
        self.remote.files.clear()
        self.remote.fail_rename = self.manifest
        with self.assertRaises(OSError):
            self.deploy()
        self.assertFalse(any(path.endswith("/index.html") for event, path in self.remote.events))


class TLSHandler(socketserver.StreamRequestHandler):
    """Only the FTP commands used by ftplib; data and control require real TLS."""

    def handle(self):
        self.passive = None
        self.source = None
        self.reply("220 Loopback FTPS")
        try:
            while line := self.rfile.readline():
                command, _, value = line.decode().rstrip("\r\n").partition(" ")
                if command == "AUTH":
                    self.reply("234 TLS")
                    self.connection = self.server.context.wrap_socket(self.connection, server_side=True)
                    self.rfile = self.connection.makefile("rb")
                    self.wfile = self.connection.makefile("wb")
                elif command in ("USER", "PASS", "PBSZ", "PROT", "TYPE", "CWD"):
                    self.reply("230 OK" if command in ("USER", "PASS") else "200 OK")
                elif command == "MKD":
                    self.reply("257 Created")
                elif command == "PASV":
                    self.passive = socket.socket()
                    self.passive.bind(("127.0.0.1", 0))
                    self.passive.listen()
                    port = self.passive.getsockname()[1]
                    self.reply(f"227 Entering Passive Mode (127,0,0,1,{port // 256},{port % 256})")
                elif command in ("STOR", "RETR"):
                    remote = self.server.remote
                    if command == "RETR" and value not in remote.files:
                        self.reply("550 Missing")
                        self.passive.close()
                        self.passive = None
                        continue
                    self.reply("150 Data")
                    data, _ = self.passive.accept()
                    with self.server.context.wrap_socket(data, server_side=True) as secure:
                        if command == "STOR":
                            content = bytearray()
                            while block := secure.recv(65536):
                                content.extend(block)
                            remote.files[value] = bytes(content)
                            remote.events.append(("store", value))
                        else:
                            secure.sendall(remote.files[value])
                        secure.unwrap().close()
                    self.passive.close()
                    self.passive = None
                    self.reply("226 Done")
                elif command == "RNFR":
                    self.source = value
                    self.reply("350 Rename")
                elif command == "RNTO":
                    self.server.remote.rename(self.source, value)
                    self.reply("250 Renamed")
                else:
                    self.reply("502 Unsupported")
        finally:
            if self.passive:
                self.passive.close()

    def reply(self, value):
        self.wfile.write((value + "\r\n").encode())
        self.wfile.flush()

    def finish(self):
        try:
            super().finish()
        finally:
            self.connection.close()


class TLSServer(socketserver.ThreadingTCPServer):
    daemon_threads = True


class FTPSIntegrationTests(DeploymentFixture, unittest.TestCase):
    def test_real_tls_initial_and_followup(self):
        certificate = self.base / "certificate.pem"
        key = self.base / "key.pem"
        subprocess.run([
            "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
            "-keyout", str(key), "-out", str(certificate), "-days", "1",
            "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost",
        ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(certificate, key)
        with TLSServer(("127.0.0.1", 0), TLSHandler) as server:
            server.context = context
            server.remote = self.remote
            thread = threading.Thread(target=server.serve_forever)
            thread.start()
            try:
                original_context = ssl.create_default_context
                with patch.dict(os.environ, {
                    "FTP_HOST": f"localhost:{server.server_address[1]}",
                    "FTP_USER": "loopback", "FTP_PASSWORD": "loopback",
                }), patch.object(deploy_pr.ssl, "create_default_context",
                                 side_effect=lambda: original_context(cafile=str(certificate))):
                    for phase, expected in (("initial", 4), ("unchanged followup", 0)):
                        before = len([event for event in self.remote.events if event[0] == "store"])
                        started = time.monotonic()
                        with patch("sys.stdout", new=io.StringIO()):
                            changed = deploy_pr.deploy(
                                self.root, self.config, self.target, deploy_pr.connection
                            )
                        self.assertEqual(len(changed), expected)
                        elapsed = time.monotonic() - started
                        uploads = len([event for event in self.remote.events if event[0] == "store"]) - before
                        print(
                            f"Loopback FTPS {phase}: {elapsed:.3f}s; "
                            f"{len(changed)} changed, {4 - len(changed)} unchanged package files; "
                            f"{uploads} STOR transfers (includes config, index, manifest state).",
                            flush=True,
                        )
            finally:
                server.shutdown()
                thread.join()
        self.assertTrue(json.loads(self.remote.files[self.manifest])["complete"])


if __name__ == "__main__":
    unittest.main()
