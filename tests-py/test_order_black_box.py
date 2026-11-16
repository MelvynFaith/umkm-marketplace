"""Black-box tests of the Order API through the gateway (course Software Testing session 5).

Techniques, each tied to the requirements and rules in services/order/openapi.yaml and ADR-0009:
  - equivalence partitioning of the checkout body,
  - boundary value analysis of quantity, item count and the list `limit`,
  - a decision table of actor x action x order status,
  - state transitions of the order lifecycle (FR-ORD-04).
"""
import uuid

import pytest


# --- Equivalence partitioning: checkout body (FR-ORD-02) -------------------------------------------------------

@pytest.mark.parametrize(
    "name, body, status, code",
    [
        ("valid: one item", lambda p: {"items": [{"productId": p, "quantity": 2}]}, 201, None),
        ("invalid: no items key", lambda p: {}, 400, "BAD_REQUEST"),
        ("invalid: items is not a list", lambda p: {"items": "x"}, 400, "BAD_REQUEST"),
        ("invalid: empty items", lambda p: {"items": []}, 400, "BAD_REQUEST"),
        ("invalid: extra top-level field", lambda p: {"items": [{"productId": p, "quantity": 1}], "unitPrice": 1}, 400, "BAD_REQUEST"),
        ("invalid: extra item field", lambda p: {"items": [{"productId": p, "quantity": 1, "price": 1}]}, 400, "BAD_REQUEST"),
        ("invalid: missing quantity", lambda p: {"items": [{"productId": p}]}, 400, "BAD_REQUEST"),
        ("invalid: missing productId", lambda p: {"items": [{"quantity": 1}]}, 400, "BAD_REQUEST"),
        ("invalid: productId is a number", lambda p: {"items": [{"productId": 1, "quantity": 1}]}, 400, "BAD_REQUEST"),
        ("invalid: quantity is a string", lambda p: {"items": [{"productId": p, "quantity": "2"}]}, 400, "BAD_REQUEST"),
        ("invalid: quantity is fractional", lambda p: {"items": [{"productId": p, "quantity": 1.5}]}, 400, "BAD_REQUEST"),
        ("invalid: duplicate productId", lambda p: {"items": [{"productId": p, "quantity": 1}, {"productId": p, "quantity": 1}]}, 400, "BAD_REQUEST"),
        ("invalid: unknown product", lambda p: {"items": [{"productId": "tidak-ada", "quantity": 1}]}, 400, "PRODUCT_NOT_FOUND"),
    ],
)
def test_checkout_body_partitions(api, name, body, status, code):
    product = api.new_product(50)
    response = api.post("/orders", "buyer", json=body(product), headers={"Idempotency-Key": str(uuid.uuid4())})
    assert response.status_code == status, f"{name}: {response.text}"
    if code:
        assert response.json()["error"]["code"] == code
        assert response.json()["error"]["correlationId"]
    else:
        assert response.json()["status"] == "PENDING_PAYMENT"
        api.post(f"/orders/{response.json()['id']}/cancel", "buyer")


@pytest.mark.parametrize(
    "headers, status, code",
    [
        ({"Idempotency-Key": "bukan-uuid"}, 400, "IDEMPOTENCY_KEY_REQUIRED"),
        ({}, 400, "IDEMPOTENCY_KEY_REQUIRED"),
    ],
)
def test_checkout_idempotency_key_partitions(api, headers, status, code):
    product = api.new_product(5)
    response = api.post("/orders", "buyer", json={"items": [{"productId": product, "quantity": 1}]}, headers=headers)
    assert response.status_code == status
    assert response.json()["error"]["code"] == code


def test_checkout_rejects_other_media_type(api):
    product = api.new_product(5)
    response = api.post("/orders", "buyer", data="items=1", headers={"Idempotency-Key": str(uuid.uuid4()),
                                                                     "Content-Type": "text/plain"})
    assert response.status_code == 415
    assert response.json()["error"]["code"] == "UNSUPPORTED_MEDIA_TYPE"
    assert api.stock(product)["reserved"] == 0


# --- Boundary value analysis ------------------------------------------------------------------------------------

@pytest.mark.parametrize(
    "quantity, status, code",
    [
        (-1, 400, "BAD_REQUEST"),
        (0, 400, "BAD_REQUEST"),       # just below the minimum
        (1, 201, None),                # minimum
        (2, 201, None),                # just above the minimum
        (99, 409, "STOCK_CONFLICT"),   # valid quantity, more than the stock of 50
        (100, 409, "STOCK_CONFLICT"),  # maximum: passes validation, Catalog refuses the stock
        (101, 400, "BAD_REQUEST"),     # just above the maximum: refused before Catalog
    ],
)
def test_quantity_boundaries(api, quantity, status, code):
    product = api.new_product(50)
    response = api.checkout("buyer", [{"productId": product, "quantity": quantity}])
    assert response.status_code == status, response.text
    if code:
        assert response.json()["error"]["code"] == code
        assert api.stock(product)["reserved"] == 0, "a refused checkout must not hold stock"
    else:
        assert api.stock(product)["reserved"] == quantity
        assert api.post(f"/orders/{response.json()['id']}/cancel", "buyer").status_code == 200
        assert api.stock(product)["reserved"] == 0


@pytest.mark.parametrize(
    "stock, quantity, status",
    [(5, 4, 201), (5, 5, 201), (5, 6, 409), (1, 1, 201), (0, 1, 409)],
)
def test_stock_boundaries(api, stock, quantity, status):
    """Quantity against available stock: below, at and above the limit (FR-ORD-03, NFR-REL-04)."""
    product = api.new_product(stock)
    response = api.checkout("buyer", [{"productId": product, "quantity": quantity}])
    assert response.status_code == status, response.text
    if status == 201:
        assert api.stock(product)["available"] == stock - quantity
        api.post(f"/orders/{response.json()['id']}/cancel", "buyer")
    assert api.stock(product)["available"] == stock


@pytest.mark.parametrize("count, status, code", [(0, 400, "BAD_REQUEST"), (20, 400, "PRODUCT_NOT_FOUND"), (21, 400, "BAD_REQUEST")])
def test_item_count_boundaries(api, count, status, code):
    """20 items is the maximum. Unknown products let the test tell 'rejected by Order' from 'passed validation'."""
    items = [{"productId": f"tidak-ada-{i}", "quantity": 1} for i in range(count)]
    response = api.checkout("buyer", items)
    assert response.status_code == status, response.text
    assert response.json()["error"]["code"] == code


@pytest.mark.parametrize("limit, status", [("0", 400), ("1", 200), ("2", 200), ("49", 200), ("50", 200), ("51", 400), ("-1", 400), ("abc", 400), ("1.5", 400)])
def test_list_limit_boundaries(api, limit, status):
    response = api.get(f"/orders?limit={limit}", "buyer")
    assert response.status_code == status, response.text
    if status == 400:
        assert response.json()["error"]["code"] == "BAD_REQUEST"
    else:
        assert len(response.json()["nodes"]) <= int(limit)


def test_list_status_filter_partitions(api):
    assert api.get("/orders?status=PENDING_PAYMENT", "buyer").status_code == 200
    assert api.get("/orders?status=BUKAN_STATUS", "buyer").status_code == 400


def test_pagination_returns_every_order_once(api):
    product = api.new_product(100)
    created = [api.checkout("other_buyer", [{"productId": product, "quantity": 1}]).json()["id"] for _ in range(3)]
    seen, cursor = [], None
    for _ in range(10):
        page = api.get("/orders?limit=1" + (f"&cursor={cursor}" if cursor else ""), "other_buyer").json()
        seen += [node["id"] for node in page["nodes"]]
        cursor = page["pageInfo"]["nextCursor"]
        if not page["pageInfo"]["hasNextPage"]:
            break
    assert set(created) <= set(seen)
    assert len(seen) == len(set(seen)), "no order may appear on two pages"
    for order_id in created:
        api.post(f"/orders/{order_id}/cancel", "other_buyer")


# --- Decision table: actor x action x status ---------------------------------------------------------------------
# Through the gateway the role is checked first (403 for the wrong role, whoever owns the order). Order then
# decides visibility (404 for a buyer or seller who is not the order's own), then the status (409). Repeating an
# action on its target status answers 200 without a second effect.

ACTIONS = {
    # action: (allowed role, status it starts from, status it ends in)
    "cancel": ("buyer", "PENDING_PAYMENT", "CANCELLED"),
    "ship": ("seller", "PAID", "SHIPPED"),
    "complete": ("buyer", "SHIPPED", "COMPLETED"),
}
STATES = ["PENDING_PAYMENT", "PAID", "SHIPPED", "COMPLETED", "CANCELLED"]
ACTOR_ROLE = {"buyer": "buyer", "other_buyer": "buyer", "seller": "seller", "other_seller": "seller"}
OWNERS = {"buyer", "seller"}  # the buyer who placed the order and the seller of its shop


def expected(action, actor, state):
    role, start, end = ACTIONS[action]
    if ACTOR_ROLE[actor] != role:
        return 403, "FORBIDDEN"
    if actor not in OWNERS:
        return 404, "NOT_FOUND"
    if state == end:
        return 200, None
    if state != start:
        return 409, "INVALID_TRANSITION"
    return 200, None


DECISION_CASES = [(a, who, s) for a in ACTIONS for who in ("buyer", "seller", "other_buyer", "other_seller") for s in STATES]


@pytest.mark.parametrize("action, actor, state", DECISION_CASES, ids=[f"{a}-{w}-{s}" for a, w, s in DECISION_CASES])
def test_action_decision_table(api, action, actor, state):
    order_id = api.order_in_state(state)
    status, code = expected(action, actor, state)
    response = api.post(f"/orders/{order_id}/{action}", actor)
    assert response.status_code == status, response.text
    if code:
        assert response.json()["error"]["code"] == code
    if status == 200:
        assert response.json()["status"] == ACTIONS[action][2]
    elif status == 404:
        assert api.get(f"/orders/{order_id}", "buyer").json()["status"] == state, "a refused action must not change the order"


# --- State transitions (FR-ORD-04) ------------------------------------------------------------------------------

def test_valid_path_pending_paid_shipped_completed(api):
    product = api.new_product(5)
    order = api.checkout("buyer", [{"productId": product, "quantity": 2}]).json()
    assert order["status"] == "PENDING_PAYMENT" and set(order["_links"]) == {"self", "pay", "cancel"}
    assert api.stock(product) == {"onHand": 5, "reserved": 2, "available": 3}

    assert api.pay(order["id"]).status_code == 200
    assert api.wait_status(order["id"], "buyer", "PAID") == "PAID"
    assert api.stock(product) == {"onHand": 3, "reserved": 0, "available": 3}, "payment commits the stock exactly once"
    assert set(api.get(f"/orders/{order['id']}", "seller").json()["_links"]) == {"self", "ship"}

    assert api.post(f"/orders/{order['id']}/ship", "seller").json()["status"] == "SHIPPED"
    assert set(api.get(f"/orders/{order['id']}", "buyer").json()["_links"]) == {"self", "complete"}
    assert api.post(f"/orders/{order['id']}/complete", "buyer").json()["status"] == "COMPLETED"
    assert api.get(f"/orders/{order['id']}", "buyer").json()["_links"].keys() == {"self"}


def test_status_never_moves_backwards(api):
    for state in ("PAID", "SHIPPED", "COMPLETED"):
        order_id = api.order_in_state(state)
        assert api.post(f"/orders/{order_id}/cancel", "buyer").status_code == 409
        assert api.get(f"/orders/{order_id}", "buyer").json()["status"] == state


@pytest.mark.parametrize("outcome, final", [("deny", "CANCELLED"), ("cancel", "CANCELLED"), ("expire", "EXPIRED")])
def test_failed_payment_ends_the_order_and_frees_the_stock(api, outcome, final):
    product = api.new_product(3)
    order = api.checkout("buyer", [{"productId": product, "quantity": 1}]).json()
    assert api.stock(product)["reserved"] == 1
    assert api.pay(order["id"], outcome).status_code == 200
    assert api.wait_status(order["id"], "buyer", final) == final
    assert api.stock(product) == {"onHand": 3, "reserved": 0, "available": 3}


def test_duplicate_payment_notification_changes_nothing(api):
    product = api.new_product(4)
    order = api.checkout("buyer", [{"productId": product, "quantity": 1}]).json()
    assert api.pay(order["id"]).json()["duplicate"] is False
    assert api.wait_status(order["id"], "buyer", "PAID") == "PAID"
    assert api.pay(order["id"]).json()["duplicate"] is True
    assert api.stock(product)["onHand"] == 3, "a repeated notification must not commit the stock twice"


def test_idempotent_checkout_and_conflicting_replay(api):
    product = api.new_product(5)
    key = str(uuid.uuid4())
    first = api.checkout("buyer", [{"productId": product, "quantity": 1}], key)
    again = api.checkout("buyer", [{"productId": product, "quantity": 1}], key)
    assert first.status_code == again.status_code == 201
    assert again.json()["id"] == first.json()["id"] and again.headers["Idempotent-Replayed"] == "true"
    assert api.stock(product)["reserved"] == 1, "a replay must not reserve twice"
    other = api.checkout("buyer", [{"productId": product, "quantity": 2}], key)
    assert other.status_code == 409 and other.json()["error"]["code"] == "IDEMPOTENCY_CONFLICT"
    api.post(f"/orders/{first.json()['id']}/cancel", "buyer")


def test_last_unit_goes_to_exactly_one_buyer(api):
    product = api.new_product(1)
    first = api.checkout("buyer", [{"productId": product, "quantity": 1}])
    second = api.checkout("other_buyer", [{"productId": product, "quantity": 1}])
    assert (first.status_code, second.status_code) == (201, 409)
    assert second.json()["error"]["code"] == "STOCK_CONFLICT"
    assert api.stock(product)["reserved"] == 1
    api.post(f"/orders/{first.json()['id']}/cancel", "buyer")
    assert api.checkout("other_buyer", [{"productId": product, "quantity": 1}]).status_code == 201


def test_order_across_two_shops_is_refused(api):
    mine = api.new_product(5)
    other = api.new_product(5, shop="shop-other", seller="other_seller")
    response = api.checkout("buyer", [{"productId": mine, "quantity": 1}, {"productId": other, "quantity": 1}])
    assert response.status_code == 400 and response.json()["error"]["code"] == "MULTIPLE_SHOPS"
    assert api.stock(mine)["reserved"] == 0 and api.stock(other)["reserved"] == 0
