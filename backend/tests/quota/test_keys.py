"""Visitor keys for the daily answer limit (F10.1): IPv6 grouped by /64, hashed."""

import pytest

from app.quota import client_group, client_hash

SECRET = b"s" * 32


@pytest.mark.parametrize(
    ("host", "group"),
    [
        ("203.0.113.7", "203.0.113.7"),
        ("2001:db8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::/64"),
        ("2001:db8:1:2::1", "2001:db8:1:2::/64"),
        ("::ffff:203.0.113.7", "203.0.113.7"),  # IPv4-mapped
        ("testclient", "testclient"),
        ("unknown", "unknown"),
    ],
)
def test_the_group(host: str, group: str) -> None:
    assert client_group(host) == group


def test_one_ipv6_64_is_one_visitor_and_the_next_64_another() -> None:
    a = client_hash(SECRET, "2001:db8:1:2::1")
    assert a == client_hash(SECRET, "2001:db8:1:2:ffff:ffff:ffff:ffff")
    assert a != client_hash(SECRET, "2001:db8:1:3::1")


def test_the_hash_is_keyed_and_hides_the_address() -> None:
    key = client_hash(SECRET, "203.0.113.7")
    assert len(key) == 64 and all(c in "0123456789abcdef" for c in key)
    assert "203" not in key
    assert key == client_hash(SECRET, "203.0.113.7")
    assert key != client_hash(b"t" * 32, "203.0.113.7")
    assert key != client_hash(SECRET, "203.0.113.8")
