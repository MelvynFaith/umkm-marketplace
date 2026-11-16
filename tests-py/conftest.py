"""Shared fixtures for the API (pytest) and browser (Selenium) suites.

Both suites run against scripts/test-stack.ts: the real gateway, Auth (database mode), Catalog, Order and
Payment handlers on loopback, with in-memory databases. Start it first:

    node --import tsx scripts/test-stack.ts

Set STACK_GATEWAY_URL or STACK_CONTROL_URL if the stack runs on other ports.
"""
import os
import uuid

import pytest
import requests

GATEWAY = os.environ.get("STACK_GATEWAY_URL", "http://127.0.0.1:3000").rstrip("/")
CONTROL = os.environ.get("STACK_CONTROL_URL", "http://127.0.0.1:3999").rstrip("/")
FRONTEND = os.environ.get("STACK_FRONTEND_URL", "http://127.0.0.1:5173").rstrip("/")


class Api:
    """Thin client for the gateway with one JWT per demo identity."""

    def __init__(self, tokens):
        self.tokens = tokens

    def request(self, method, path, who=None, **kwargs):
        headers = dict(kwargs.pop("headers", {}))
        if who:
            headers["Authorization"] = f"Bearer {self.tokens[who]}"
        return requests.request(method, GATEWAY + path, headers=headers, timeout=30, **kwargs)

    def get(self, path, who=None, **kwargs):
        return self.request("GET", path, who, **kwargs)

    def post(self, path, who=None, **kwargs):
        return self.request("POST", path, who, **kwargs)

    def checkout(self, who, items, key=None):
        headers = {"Idempotency-Key": key or str(uuid.uuid4())}
        return self.post("/orders", who, json={"items": items}, headers=headers)

    def graphql(self, query, who=None, variables=None):
        response = self.post("/graphql", who, json={"query": query, "variables": variables or {}})
        assert response.status_code == 200, response.text
        return response.json()

    def new_product(self, stock, name=None, shop="shop-d", seller="seller"):
        """Creates a FOOD product with the given stock through Catalog's createProduct mutation."""
        body = self.graphql(
            "mutation($i: CreateProductInput!) { createProduct(input: $i) { id } }",
            seller,
            {"i": {"shopId": shop, "category": "FOOD", "name": name or f"Produk uji {uuid.uuid4().hex[:8]}",
                   "price": 10000, "onHand": stock, "expiryDate": "2027-12-31"}},
        )
        assert "errors" not in body, body
        return body["data"]["createProduct"]["id"]

    def order_in_state(self, state, product=None, buyer="buyer", seller="seller"):
        """Creates an order and walks it to PENDING_PAYMENT, PAID, SHIPPED, COMPLETED or CANCELLED."""
        product = product or self.new_product(1000, shop="shop-d" if seller == "seller" else "shop-other", seller=seller)
        created = self.checkout(buyer, [{"productId": product, "quantity": 1}])
        assert created.status_code == 201, created.text
        order_id = created.json()["id"]
        if state == "CANCELLED":
            assert self.post(f"/orders/{order_id}/cancel", buyer).status_code == 200
        elif state != "PENDING_PAYMENT":
            assert self.pay(order_id).status_code == 200
            assert self.wait_status(order_id, buyer, "PAID") == "PAID"
            if state in ("SHIPPED", "COMPLETED"):
                assert self.post(f"/orders/{order_id}/ship", seller).status_code == 200
            if state == "COMPLETED":
                assert self.post(f"/orders/{order_id}/complete", buyer).status_code == 200
        return order_id

    def stock(self, product_id):
        return requests.get(f"{CONTROL}/stock/{product_id}", timeout=10).json()

    def pay(self, order_id, outcome="settlement"):
        return requests.post(f"{CONTROL}/pay", json={"orderId": order_id, "outcome": outcome}, timeout=30)

    def wait_status(self, order_id, who, status, attempts=20):
        import time

        for _ in range(attempts):
            current = self.get(f"/orders/{order_id}", who).json().get("status")
            if current == status:
                return current
            time.sleep(0.5)
        return current


@pytest.fixture(scope="session")
def api():
    try:
        health = requests.get(f"{CONTROL}/health", timeout=5)
    except requests.RequestException as error:
        pytest.exit(f"Test stack is not running ({error}). Start: node --import tsx scripts/test-stack.ts", returncode=2)
    assert health.status_code == 200
    return Api(requests.get(f"{CONTROL}/tokens", timeout=10).json())
