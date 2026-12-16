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
    if width == 390:
        page.select_option("#backend", "gpu")
        page.evaluate("Object.defineProperty(navigator,'gpu',{value:undefined})")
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
        assert run["count"] == run["usage"]["completion_tokens"] <= 8
        assert run["source"] is None
        assert run["scope"] == "scope://onitok.com/onitok/local"
        assert run["service_ref"] == "service://onitok.com/onitok/local/lab"
        if width == 390:
            assert run["requested"] == "gpu" and run["backend"] == "WASM · CPU"
            expect(page.locator("#load")).to_contain_text("generuje CPU")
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
    page.click("#documents")
    page.set_input_files(
        "#docFile", {"name": "bad.txt", "mimeType": "text/plain", "buffer": b"\xff"}
    )
    expect(page.locator("#ranking")).to_contain_text("UTF-8")
    page.set_input_files(
        "#docFile",
        {
            "name": "notes.md",
            "mimeType": "text/markdown",
            "buffer": b"LOCAL-EXAMPLE\nSecond line",
        },
    )
    page.fill("#query", "LOCAL")
    expect(page.locator("#best")).to_have_text("LOCAL-EXAMPLE")
    page.click("#example")
    expect(page.locator("#best")).to_contain_text("R-17")
    page.click("#use")
    page.fill("#prompt", "unrelated")
    page.click("#run")
    expect(page.locator("#error")).to_contain_text(
        "Brak pasującego" if models else "GGUF"
    )
    page.fill("#prompt", "What is the code of the purple bicycle?")
    if models:
        page.select_option("#limit", "32")
        page.click("#run")
        page.locator("#run:enabled").wait_for()
        assert page.is_hidden("#error"), page.inner_text("#error")
        with page.expect_download() as downloaded:
            page.click("#save")
        result = json.loads(Path(downloaded.value.path()).read_text())
        assert result["source"]["number"] == 1
        assert "R-17" in result["source"]["content"] and "R-22" not in json.dumps(
            result
        )
        assert result["limit"] == 32
        print("RAG", width, "R-17" in result["answer"], flush=True)
        page.click("#documents")
        page.click("#plain")
        page.click("#run")
        page.locator("#run:enabled").wait_for()
        page.click("#compare")
        expect(page.locator("#difference")).to_contain_text("kontekst")
        expect(page.locator("#first")).to_contain_text("R-17")
        expect(page.locator("#second")).to_contain_text("Bez RAG")
        page.keyboard.press("Escape")
        page.click("#documents")
        page.click("#use")
    count = page.inner_text("#count")
    page.click("#projects")
    page.fill("#projectName", "<b>test</b>")
    page.click("#store:enabled")
    expect(page.locator("#catalog strong")).to_have_text("<b>test</b>")
    page.keyboard.press("Escape")
    page.click("#reset")
    page.locator("#run:enabled").wait_for()
    expect(page.locator("#count")).to_have_text("0")
    assert page.inner_text("#device") == "CPU"
    assert not errors, errors
    assert not requests, requests
    assert not page.input_value("#corpus")
    context.set_offline(False)
    page.close()
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(site, wait_until="networkidle")
    context.set_offline(True)
    page.on("request", lambda r: requests.append(r.resource_type))
    expect(page.locator("#count")).to_have_text("0")
    page.on("dialog", lambda d: d.accept())
    page.click("#projects")
    page.locator("#catalog button").first.click()
    expect(page.locator("#count")).to_have_text(count)
    expect(page.locator("#excerpt")).to_contain_text("R-17")
    assert page.inner_text("#device") == "CPU"
    page.click("#projects")
    page.fill("#scope", "scope://org/a/b/../other")
    page.click("#switchScope")
    expect(page.locator("#notice")).to_contain_text("Użyj scope")
    for uri in [
        "scope://onitok.com/team/demo/desk/ola",
        "scope://onitok.com/team/demo/desk/ewa",
        "scope://onitok.com/onitok/local",
    ]:
        page.fill("#scope", uri)
        page.click("#switchScope")
        expect(page.locator("#activeScope")).to_have_text(uri)
        expect(page.locator("#count")).to_have_text("0")
        assert not page.input_value("#corpus")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        if not uri.endswith("/local"):
            expect(page.locator("#notice")).to_contain_text("Brak zapisanych")
            if uri.endswith("/ola"):
                page.fill("#projectName", "private")
                page.click("#store:enabled")
                expect(page.locator("#catalog strong")).to_have_text("private")
    expect(page.locator("#catalog strong")).to_have_text("<b>test</b>")
    page.locator("#catalog button").last.click()
    expect(page.locator("#notice")).to_contain_text("Brak zapisanych")
    assert not errors and not requests, (errors, requests)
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
