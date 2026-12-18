"""Security policy for the sandbox address: which URLs the agent server agrees to call.

The sandbox address comes from the browser (settings window, or a ClawBot request such as « Change l'adresse de la
sandbox pour https://… »). The server then calls it (state polling, camera relays, missions, status check), so an
address is a server-side request target: it must never let a user reach the server's own network (SSRF).

Rules (check()):
- parsed with urllib.parse, never with a regex alone; scheme, host, port, path, query, fragment and credentials are
  checked one by one; IDN host names are encoded with the idna codec, ambiguous numeric hosts (« 2130706433 »,
  « 0x7f.1 », « 127.1 ») are refused;
- https only, on port 443 only, unless the host is explicitly allowed by the server configuration
  (`sandbox_allowed_hosts`, `IQ_SANDBOX_ALLOWED_HOSTS`): the sandbox of the hackathon is a plain-http Tailscale host
  on port 3013, so the host:port of the default `api_url` is always allowed;
- every address the host name resolves to must be public (ipaddress.is_global): loopback, private, shared (CGNAT /
  Tailscale), link-local, multicast, reserved and unspecified ranges are refused, as well as local names
  (localhost, *.local, *.internal…), unless the host is allowed or `sandbox_allow_private` is set (local development);
- cloud metadata endpoints (169.254.169.254, fd00:ec2::254, 100.100.100.200, metadata.google.internal…) and
  link-local ranges are refused in every case, even for an allowed host or with `sandbox_allow_private`;
- redirects are never followed by the server (relays, status check, missions: clawbot/api.py), and the connections
  opened by the relays and the status check check the address they really reached (guarded_session()), so a DNS
  answer that changes after the check (DNS rebinding) cannot reach an internal address either.

Nothing here reads or writes environment variables, files or any setting other than the sandbox address.
"""
from __future__ import annotations

import ipaddress
import re
import socket
import threading
import time
from dataclasses import dataclass, field
from typing import Callable, Iterable
from urllib.parse import urlsplit

import requests
from requests.adapters import HTTPAdapter
from urllib3.connection import HTTPConnection, HTTPSConnection
from urllib3.connectionpool import HTTPConnectionPool, HTTPSConnectionPool

_Session = requests.Session  # bound at import: the guarded client is always a real requests session
MAX_URL_LENGTH = 512
# refused in every case: cloud metadata services and their well-known names
METADATA_IPS = {ipaddress.ip_address(a) for a in ("169.254.169.254", "169.254.170.2", "fd00:ec2::254",
                                                   "100.100.100.200", "192.0.0.192")}
METADATA_NAMES = {"metadata", "metadata.google.internal", "metadata.goog", "instance-data", "instance-data.ec2.internal"}
LOCAL_SUFFIXES = (".localhost", ".local", ".internal", ".intranet", ".lan", ".home", ".corp", ".localdomain",
                  ".home.arpa", ".in-addr.arpa", ".ip6.arpa")
HOST_CHARS = re.compile(r"^[a-z0-9.-]+$")
NUMERIC_LABEL = re.compile(r"^(0x[0-9a-f]*|[0-9]+)$")  # « 0x7f.1 », « 2130706433 », « 127.1 »: not canonical IPs
LABEL = re.compile(r"^(?!-)[a-z0-9-]{1,63}(?<!-)$")

Resolver = Callable[[str, int], list[str]]


class SandboxURLError(ValueError):
    """Address refused: the message is shown to the operator (French, no secret, no internal detail)."""


def system_resolver(host: str, port: int) -> list[str]:
    """Every address the host name resolves to (IPv4 and IPv6)."""
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError) as e:
        raise SandboxURLError(f"le nom « {host} » ne correspond à aucune machine connue") from e
    return sorted({info[4][0].split("%")[0] for info in infos})


def _ip(text: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    try:
        ip = ipaddress.ip_address(text.strip("[]"))
    except ValueError:
        return None
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:  # ::ffff:127.0.0.1 is 127.0.0.1
        return ip.ipv4_mapped
    return ip


def always_forbidden(ip) -> bool:
    """Metadata endpoints and link-local addresses: never, whatever the configuration."""
    return ip in METADATA_IPS or ip.is_link_local or ip.is_multicast or ip.is_unspecified


def is_public(ip) -> bool:
    return ip.is_global and not (always_forbidden(ip) or ip.is_reserved or ip.is_private or ip.is_loopback)


@dataclass(frozen=True)
class AllowedHost:
    """One entry of the server allow-list: an exact host name (or « *.suffix ») and, optionally, one port."""
    host: str
    port: int | None = None

    @classmethod
    def parse(cls, entry: str) -> "AllowedHost":
        entry = entry.strip().lower()
        if "://" in entry:  # an URL was given: keep its host and port
            parts = urlsplit(entry)
            return cls(parts.hostname or "", parts.port)
        host, _, port = entry.rpartition(":") if entry.count(":") == 1 else (entry, "", "")
        return cls(host, int(port) if port.isdigit() else None)

    def matches(self, host: str, port: int) -> bool:
        if self.port is not None and port != self.port:
            return False
        if self.host.startswith("*."):
            return host.endswith(self.host[1:]) and host != self.host[2:]
        return host == self.host


@dataclass(frozen=True)
class CheckedURL:
    url: str          # normalised: scheme://host[:port], no trailing slash
    host: str
    port: int
    allowed_host: bool  # matched the server allow-list (http, private addresses accepted)
    addresses: tuple[str, ...] = ()


@dataclass
class SandboxPolicy:
    allowed_hosts: list[AllowedHost] = field(default_factory=list)
    allow_private: bool = False  # local development only: private and loopback addresses, plain http
    resolver: Resolver = system_resolver
    cache_seconds: float = 30.0
    _cache: dict = field(default_factory=dict, repr=False)
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    @classmethod
    def from_config(cls, cfg, resolver: Resolver | None = None) -> "SandboxPolicy":
        entries: list[str] = [cfg.api_url] if getattr(cfg, "api_url", "") else []
        extra = getattr(cfg, "sandbox_allowed_hosts", None) or []
        entries += [e for e in (extra.split(",") if isinstance(extra, str) else extra) if str(e).strip()]
        return cls(allowed_hosts=[AllowedHost.parse(e) for e in entries if AllowedHost.parse(e).host],
                   allow_private=bool(getattr(cfg, "sandbox_allow_private", False)),
                   resolver=resolver or system_resolver)

    def is_allowed_host(self, host: str, port: int) -> bool:
        return any(a.matches(host, port) for a in self.allowed_hosts)

    def ip_allowed(self, host: str, port: int, ip_text: str) -> bool:
        """Is this address, really reached for host:port, acceptable? Checked again at connection time."""
        ip = _ip(ip_text)
        if ip is None or always_forbidden(ip):
            return False
        if is_public(ip):
            return True
        return self.allow_private or self.is_allowed_host(host.lower().strip("[]"), port)

    def check(self, raw: object) -> CheckedURL:
        """Validates a sandbox address and returns its normalised form, or raises SandboxURLError."""
        if not isinstance(raw, str):
            raise SandboxURLError("l'adresse doit être un texte")
        text = raw.strip()
        if not text:
            raise SandboxURLError("l'adresse est vide")
        if len(text) > MAX_URL_LENGTH:
            raise SandboxURLError("l'adresse est trop longue")
        if any(c.isspace() or ord(c) < 32 or ord(c) == 127 for c in text) or "\\" in text:
            raise SandboxURLError("l'adresse contient des espaces ou des caractères invalides")
        now = time.monotonic()
        with self._lock:
            hit = self._cache.get(text)
            if hit and now - hit[0] < self.cache_seconds:
                if isinstance(hit[1], SandboxURLError):
                    raise hit[1]
                return hit[1]
        try:
            result: CheckedURL | SandboxURLError = self._check(text)
        except SandboxURLError as e:
            result = e
        with self._lock:
            if len(self._cache) > 256:
                self._cache.clear()
            self._cache[text] = (now, result)
        if isinstance(result, SandboxURLError):
            raise result
        return result

    def _check(self, text: str) -> CheckedURL:
        try:
            parts = urlsplit(text)
            port = parts.port
        except ValueError as e:
            raise SandboxURLError("l'adresse est mal formée (port ou hôte invalide)") from e
        scheme = parts.scheme.lower()
        if scheme not in ("http", "https"):
            raise SandboxURLError("seules les adresses https:// sont acceptées")
        if parts.username is not None or parts.password is not None or "@" in parts.netloc:
            raise SandboxURLError("l'adresse ne doit pas contenir d'identifiant ni de mot de passe")
        if parts.query or parts.fragment or "?" in text or "#" in text or ";" in parts.path:
            raise SandboxURLError("l'adresse ne doit contenir ni paramètre (?…) ni ancre (#…)")
        if parts.path not in ("", "/"):
            raise SandboxURLError("l'adresse doit être celle du serveur, sans chemin (https://machine[:port])")
        host = (parts.hostname or "").lower().rstrip(".")
        if not host:
            raise SandboxURLError("l'adresse ne contient pas de nom de machine")
        ip = _ip(host)
        if ip is None:
            try:
                host = host.encode("idna").decode("ascii")
            except UnicodeError as e:
                raise SandboxURLError("le nom de machine est invalide") from e
            if not HOST_CHARS.match(host) or not all(LABEL.match(label) for label in host.split(".")):
                raise SandboxURLError("le nom de machine est invalide")
            labels = host.split(".")
            if all(NUMERIC_LABEL.match(label) for label in labels) or labels[-1].isdigit():
                raise SandboxURLError("adresse IP ambiguë : écrivez-la sous la forme habituelle (a.b.c.d)")
        if port is None:
            port = 443 if scheme == "https" else 80
        if not 0 < port < 65536:
            raise SandboxURLError("le port est invalide")
        allowed = self.is_allowed_host(host if ip is None else str(ip), port)
        if host in METADATA_NAMES or (ip is not None and always_forbidden(ip)):
            raise SandboxURLError("cette destination est interdite (service interne ou de métadonnées)")
        if not allowed:
            if scheme != "https" and not self.allow_private:
                raise SandboxURLError("seules les adresses https:// sont acceptées")
            if port != 443 and not self.allow_private:
                raise SandboxURLError(f"le port {port} n'est pas autorisé (seul 443 l'est pour une nouvelle adresse)")
            if ip is None and (host == "localhost" or host.endswith(LOCAL_SUFFIXES) or "." not in host) \
                    and not self.allow_private:
                raise SandboxURLError("les noms de machine locaux ou internes ne sont pas acceptés")
        if ip is not None:
            addresses = [str(ip)]
        else:
            try:
                addresses = self.resolver(host, port)
            except SandboxURLError:
                if not allowed:
                    raise
                addresses = []  # a host allowed by the server (Tailscale name) may not resolve right now
        if not addresses and not allowed:
            raise SandboxURLError(f"le nom « {host} » ne correspond à aucune machine connue")
        for a in addresses:
            a_ip = _ip(a)
            if a_ip is None or always_forbidden(a_ip):
                raise SandboxURLError("cette destination est interdite (service interne ou de métadonnées)")
            if not is_public(a_ip) and not (allowed or self.allow_private):
                raise SandboxURLError("cette adresse mène à un réseau privé ou interne : elle n'est pas acceptée")
        netloc = f"[{ip}]" if isinstance(ip, ipaddress.IPv6Address) else (str(ip) if ip is not None else host)
        default = 443 if scheme == "https" else 80
        url = f"{scheme}://{netloc}" + (f":{port}" if parts.port is not None and port != default else "")
        return CheckedURL(url=url, host=host if ip is None else str(ip), port=port, allowed_host=allowed,
                          addresses=tuple(addresses))


# --- connections that check the address they really reached (DNS rebinding) ---------------------------------------

class ForbiddenPeer(ConnectionError):
    pass


def _guard(conn, allow_ip: Callable[[str, int, str], bool]) -> None:
    peer = conn.sock.getpeername()[0] if conn.sock is not None else ""
    if not allow_ip(conn.host, conn.port, peer):
        conn.close()
        raise ForbiddenPeer(f"connexion refusée : {conn.host} mène à une adresse interdite")


def guarded_session(allow_ip: Callable[[str, int, str], bool], extra: Iterable[str] = ()) -> requests.Session:
    """requests.Session whose connections are closed at once when the peer address is not allowed, and which never
    follows a redirect (max_redirects = 0: a redirect raises instead of being followed)."""

    class Conn(HTTPConnection):
        def connect(self):
            super().connect()
            _guard(self, allow_ip)

    class SConn(HTTPSConnection):
        def connect(self):
            super().connect()
            _guard(self, allow_ip)

    class Pool(HTTPConnectionPool):
        ConnectionCls = Conn

    class SPool(HTTPSConnectionPool):
        ConnectionCls = SConn

    class Adapter(HTTPAdapter):
        def init_poolmanager(self, *args, **kwargs):
            super().init_poolmanager(*args, **kwargs)
            self.poolmanager.pool_classes_by_scheme = {"http": Pool, "https": SPool}

    s = _Session()
    s.trust_env = False  # no proxy from the environment: the peer checked must be the sandbox itself
    s.max_redirects = 0
    for prefix in ("http://", "https://", *extra):
        s.mount(prefix, Adapter())
    return s
