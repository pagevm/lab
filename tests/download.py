"""Check the two static sites in Chrome, with controlled responses instead of live weights."""

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

from playwright.sync_api import expect, sync_playwright


def serve(path):
    if path.startswith("https://"):
        return path.rstrip("/") + "/"
    server = ThreadingHTTPServer(
        ("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=path)
    )
    Thread(target=server.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{server.server_port}/"


def check(browser, catalog, lab, width):
    context = browser.new_context(viewport={"width": width, "height": 920})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    requests = []
    page.on(
        "request",
        lambda r: (
            requests.append(r.url)
            if not r.url.startswith((catalog, lab, "blob:"))
            else None
        ),
    )
    page.goto(catalog, wait_until="networkidle")
    expect(page.locator("article")).to_have_count(21)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.click("[data-filter=app]")
    expect(page.locator("article:visible")).to_have_count(3)
    page.click("[data-filter=decision]")
    expect(page.locator("article:visible")).to_have_count(8)
    page.fill("#search", "Guard")
    expect(page.locator("article:visible")).to_have_count(1)
    assert (
        page.locator("#model article:visible .primary").get_attribute("href")
        == "https://lab.pagevm.com/#model=qwen3guard-06b"
    )
    page.fill("#search", "d1")
    expect(page.locator("article:visible")).to_have_count(1)
    assert (
        page.locator("#model article:visible .primary").get_attribute("href")
        == "https://lab.pagevm.com/#model=d1-omni-600m"
    )
    page.click("[data-filter=model]")
    page.fill("#search", "xyzzy")
    expect(page.locator("#empty")).to_be_visible()
    page.fill("#search", "Qwen2.5-0.5B-Instruct")
    expect(page.locator("article:visible")).to_have_count(1)
    page.select_option("#model select", "qwen05-ms")
    card = page.locator("#model article:visible")
    assert (
        card.locator(".secondary")
        .get_attribute("href")
        .startswith("https://modelscope.cn/")
    )
    selected = card.locator(".primary").get_attribute("href")
    assert selected == "https://lab.pagevm.com/#model=qwen05-ms"
    if lab.startswith("https:"):
        card.locator(".primary").click()
    else:
        page.goto(lab + "#model=qwen05-ms", wait_until="networkidle")
    expect(page.locator("#online")).to_be_visible()
    expect(page.locator("#destination")).to_contain_text("modelscope.cn")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not requests, requests
    page.select_option("#provider", "")
    page.fill("#address", "http://localhost/bad.gguf")
    expect(page.locator("#fetchModel")).to_be_disabled()
    url = "https://download.example.org/fixture.gguf"
    page.fill("#address", url)
    page.fill("#checksum", "f" * 64)
    delivered = []

    def respond(route):
        assert "cookie" not in route.request.all_headers()
        assert "referer" not in route.request.all_headers()
        delivered.append(route.request.url)
        headers = {"access-control-allow-origin": "*"}
        if len(delivered) == 1:
            return route.fulfill(status=200, headers=headers, body=b"<html>")
        if len(delivered) == 2:
            return route.fulfill(
                status=200, headers=headers, body=b"GGUF\x03" + b"\x00" * 19
            )
        if len(delivered) == 3:
            return route.fulfill(status=403, headers=headers, body=b"")
        return route.abort()

    page.route(url, respond)
    for reason in ["GGUF v3", "Niezgodny SHA-256", "HTTP 403", "CORS"]:
        page.click("#fetchModel")
        expect(page.locator("#network")).to_contain_text(reason, timeout=10000)
        expect(page.locator("iframe")).to_have_count(0)
    assert delivered == requests == [url] * 4
    page.unroute(url)
    pending = []
    page.route(url, lambda route: pending.append(route))
    with page.expect_request(url):
        page.click("#fetchModel")
    page.click("#cancelFetch")
    assert len(pending) == 1
    pending[0].abort()
    expect(page.locator("iframe")).to_have_count(0)
    expect(page.locator("#model")).to_contain_text("demonstracyjny")
    assert not errors, errors
    context.close()
    print("Catalog and imports OK", width, flush=True)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("catalog")
    cli.add_argument("lab")
    args = cli.parse_args()
    sites = serve(args.catalog), serve(args.lab)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)
        for width in [1280, 390, 320]:
            check(browser, *sites, width)
        browser.close()
