"""Run a local or published smoke test with Playwright and optional local GGUFs."""

import argparse
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright


def verify(browser, site, models, width):
    context = browser.new_context(viewport={"width": width, "height": 960})
    page = context.new_page()
    page.set_default_timeout(45000)
    errors, requests = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(site, wait_until="networkidle")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    context.set_offline(True)
    page.on(
        "request",
        lambda r: (
            requests.append((r.method, r.resource_type, r.url.split("?")[0][:100]))
            if not r.url.startswith("blob:")
            else None
        ),
    )
    page.click("#help")
    page.keyboard.press("Escape")
    page.click("#run")
    page.locator("#stop:enabled").wait_for()
    page.click("#stop")
    expect(page.locator("#phase")).to_have_text("Zatrzymano")
    page.click("#next")
    page.click("#prev")
    page.select_option("#bits", "2")
    expect(page.locator("#rmse")).not_to_have_text("RMSE 0,000000")
    page.fill("#prompt", "   ")
    page.click("#run")
    expect(page.locator("#error")).to_be_visible()
    page.set_input_files(
        "#file",
        {"name": "bad.gguf", "mimeType": "application/octet-stream", "buffer": b"GGUF"},
    )
    expect(page.locator("#error")).to_contain_text("GGUF")
    page.fill("#prompt", "The capital of France is")
    page.select_option("#limit", "8")
    page.locator("#temp").press("Home")
    for path in models:
        page.set_input_files("#file", path)
        page.locator("#run:enabled").wait_for()
        assert page.is_hidden("#error"), page.inner_text("#error")
        expect(page.locator("#device")).to_contain_text("WASM")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.click("#next")
        page.click("#run")
        page.locator("#run:enabled").wait_for()
        assert page.is_hidden("#error"), page.inner_text("#error")
        assert int(page.inner_text("#num")) > 0
        with page.expect_download() as downloaded:
            page.click("#save")
        run = json.loads(Path(downloaded.value.path()).read_text())
        assert (
            run["answer"] == page.inner_text("#completion") and run["state"] == "done"
        )
        assert len(run["intervalMs"]) <= 8
        print(
            width,
            page.inner_text("#meta"),
            len(run["intervalMs"]),
            run["durationMs"],
            flush=True,
        )
        page.select_option("#limit", "128")
        page.click("#run")
        page.click("#stop")
        expect(page.locator("#phase")).to_have_text("Zatrzymano", timeout=30000)
        page.select_option("#limit", "8")
    page.click("#history")
    expect(page.locator("#list article")).to_have_count(1 + 2 * len(models))
    page.keyboard.press("Escape")
    page.click("#reset")
    page.locator("#run:enabled").wait_for()
    expect(page.locator("#count")).to_have_text("0")
    assert page.inner_text("#device") == "CPU"
    assert not errors, errors
    assert not requests, requests
    print("Offline OK", width, flush=True)
    context.close()


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("site")
    cli.add_argument("models", nargs="*", type=Path)
    args = cli.parse_args()
    site = args.site
    if not site.startswith("https://"):
        srv = ThreadingHTTPServer(
            ("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=site)
        )
        Thread(target=srv.serve_forever, daemon=True).start()
        site = "http://127.0.0.1:" + str(srv.server_port)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)
        verify(browser, site, args.models, 1440)
        verify(browser, site, args.models[:1], 390)
        verify(browser, site, [], 320)
        browser.close()
