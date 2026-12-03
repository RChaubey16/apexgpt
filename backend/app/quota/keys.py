"""Who a visitor is, for the daily answer limit: a keyed hash of their address.

- IPv4: the address itself.
- IPv6: its /64 network, because one device can use many addresses in its
  /64 (privacy extensions), and a /64 is what one home or phone gets.
  An IPv4-mapped IPv6 address (::ffff:203.0.113.7) counts as its IPv4 address.
- Anything else (no client address, a test client's "testclient") is used as is.

The group is hashed with HMAC-SHA256 under ANSWER_LIMIT_SECRET, so the stored
key can't be reversed into an address by trying all of them (as a plain hash
could be, with only 2^32 IPv4 addresses).
"""

import hashlib
import hmac
import ipaddress

IPV6_PREFIX = 64


def client_group(host: str) -> str:
    """The address the limit counts against: IPv6 grouped by /64."""
    try:
        address = ipaddress.ip_address(host.strip())
    except ValueError:
        return host
    if isinstance(address, ipaddress.IPv6Address):
        if address.ipv4_mapped is not None:
            return str(address.ipv4_mapped)
        return str(ipaddress.IPv6Network((address, IPV6_PREFIX), strict=False))
    return str(address)


def client_hash(secret: bytes, host: str) -> str:
    """The stored key for a visitor: 64 hex characters."""
    return hmac.new(secret, client_group(host).encode(), hashlib.sha256).hexdigest()
