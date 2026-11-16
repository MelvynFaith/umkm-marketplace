"""Automated browser tests with Selenium (course Software Testing session 12: Selenium or Cypress).

These drive the real React frontend against scripts/test-stack.ts. Google login cannot run in CI, so the stack's
login popup answers like the real one with a token for the identity chosen through the control API; every request
after login goes through the real gateway, Auth, Catalog, Order and Payment code.

Start the stack and the frontend first (see tests-py/README.md):
    node --import tsx scripts/test-stack.ts
    node --import tsx scripts/frontend-gateway.ts
"""
import os
import uuid

import pytest
import requests
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait

from conftest import CONTROL, FRONTEND

pytestmark = pytest.mark.browser
WAIT = 20


# The payment page opens the provider's checkout URL in a new tab. These hosts are mapped to loopback so that
# the suite never contacts a real payment provider.
BLOCKED_HOSTS = "MAP checkout-staging.xendit.co 127.0.0.1, MAP checkout.xendit.co 127.0.0.1"


def make_driver():
    browser = os.environ.get("BROWSER", "chrome").lower()
    headless = os.environ.get("HEADLESS", "1") != "0"
    options = webdriver.EdgeOptions() if browser == "edge" else webdriver.ChromeOptions()
    if headless:
        options.add_argument("--headless=new")
    options.add_argument("--window-size=1280,1000")
    options.add_argument("--no-sandbox")
    options.add_argument(f"--host-resolver-rules={BLOCKED_HOSTS}")
    return webdriver.Edge(options=options) if browser == "edge" else webdriver.Chrome(options=options)


@pytest.fixture()
def browser():
    try:
        driver = make_driver()
        requests.get(FRONTEND, timeout=5).raise_for_status()
    except Exception as error:  # browser, driver or frontend missing on this machine
        if os.environ.get("REQUIRE_BROWSER") == "1":  # CI: a missing browser must fail, not skip
            raise
        pytest.skip(f"browser tests need a browser driver and the frontend at {FRONTEND}: {error}")
    driver.set_window_size(1280, 1000)
    yield driver
    driver.quit()


class Page:
    def __init__(self, driver):
        self.driver = driver
        self.wait = WebDriverWait(driver, WAIT)

    def open(self, hash_path):
        self.driver.get(f"{FRONTEND}/{hash_path}")

    def click(self, xpath):
        self.wait.until(EC.element_to_be_clickable((By.XPATH, xpath))).click()

    def visible(self, xpath):
        return self.wait.until(EC.visibility_of_element_located((By.XPATH, xpath)))

    def button(self, name):
        return f"//button[normalize-space(.)='{name}']"

    def text_present(self, text):
        return self.visible(f"//*[contains(normalize-space(.), '{text}')]")

    def login_as(self, identity):
        requests.post(f"{CONTROL}/login-as", json={"identity": identity}, timeout=10).raise_for_status()
        main = self.driver.current_window_handle
        self.open("#/masuk")
        self.click(self.button("Lanjutkan dengan Google"))
        # The popup posts the token to the page and closes itself.
        self.wait.until(lambda d: len(d.window_handles) == 1 or main in d.window_handles)
        self.driver.switch_to.window(main)
        self.visible("//*[@aria-label='Menu akun']")

    def logout(self):
        self.click("//*[@aria-label='Menu akun']")
        self.click(self.button("Keluar"))


@pytest.fixture()
def page(browser):
    return Page(browser)


def test_catalog_is_public_and_guests_are_sent_to_login(page):
    # The first catalog page changes as other suites add products, so the demo product is opened directly.
    page.open("#/")
    page.visible("//*[@aria-label='Menu akun'] | //a[normalize-space(.)='Masuk']")
    page.open("#/produk/p-1")
    page.text_present("Kopi Rumpun Arabika 200 g")
    link = page.visible("//a[normalize-space(.)='Masuk untuk membeli']")
    assert link.get_attribute("href").endswith("#/masuk")


def test_buyer_checks_out_pays_and_follows_the_order_to_completed(page, api):
    product = api.new_product(5, name=f"Produk Selenium {uuid.uuid4().hex[:6]}")
    page.login_as("buyer")
    page.open(f"#/produk/{product}")
    page.click(page.button("Beli sekarang"))
    page.visible("//h1[normalize-space(.)='Detail Pesanan'] | //h2[normalize-space(.)='Detail Pesanan']")
    page.text_present("Menunggu pembayaran")
    assert api.stock(product) == {"onHand": 5, "reserved": 1, "available": 4}

    page.click(page.button("Bayar sekarang"))
    link = page.visible("//a[normalize-space(.)='Buka halaman pembayaran']")
    assert link.get_attribute("href").startswith("https://checkout-staging.xendit.co/")

    order_id = page.driver.current_url.split("/")[-1]
    assert api.pay(order_id).status_code == 200
    assert api.wait_status(order_id, "buyer", "PAID") == "PAID"
    assert api.stock(product) == {"onHand": 4, "reserved": 0, "available": 4}

    assert api.post(f"/orders/{order_id}/ship", "seller").status_code == 200
    page.click(page.button("Muat ulang status"))
    page.text_present("Dikirim")
    page.click(page.button("Pesanan sudah diterima"))
    page.text_present("Selesai")
    assert api.get(f"/orders/{order_id}", "buyer").json()["status"] == "COMPLETED"


def test_buyer_cancels_an_unpaid_order_and_the_stock_returns(page, api):
    product = api.new_product(3, name=f"Produk Batal {uuid.uuid4().hex[:6]}")
    page.login_as("buyer")
    page.open(f"#/produk/{product}")
    page.click(page.button("Beli sekarang"))
    page.text_present("Menunggu pembayaran")
    assert api.stock(product)["reserved"] == 1
    page.click(page.button("Batalkan pesanan"))
    page.click(page.button("Ya, batalkan pesanan"))
    page.text_present("Dibatalkan")
    assert api.stock(product) == {"onHand": 3, "reserved": 0, "available": 3}


def test_a_buyer_cannot_open_another_buyers_order(page, api):
    product = api.new_product(3)
    order_id = api.checkout("buyer", [{"productId": product, "quantity": 1}]).json()["id"]
    page.login_as("other_buyer")
    page.open(f"#/pesanan/{order_id}")
    page.text_present("Pesanan tidak dapat dibuka")
    api.post(f"/orders/{order_id}/cancel", "buyer")


def test_seller_sees_the_shop_and_buyers_have_no_seller_area(page):
    page.login_as("seller")
    page.open("#/seller")
    page.text_present("Kedai Rumpun")
    page.logout()
    page.login_as("buyer")
    page.open("#/seller")
    assert not page.driver.find_elements(By.XPATH, page.button("Tambah produk"))


def test_session_ends_on_logout(page):
    page.login_as("buyer")
    page.logout()
    page.open("#/pesanan")
    page.visible("//*[contains(normalize-space(.), 'Masuk') ]")
    assert not page.driver.find_elements(By.XPATH, "//*[@aria-label='Menu akun']")
