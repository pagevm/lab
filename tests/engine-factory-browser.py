"""Run the System One adapter with the real d1-omni-600m model in Chrome.

python3 tests/engine-factory-browser.py wllama-4.1.0.tgz d1-omni-600M-Q8_0.gguf
"""

import argparse
import base64
import hashlib
import json
import shutil
import sys
import tarfile
import tempfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright

APP = Path(__file__).resolve().parent.parent / "app"
sys.path.insert(0, str(APP))
from build import INTEGRITY  # noqa: E402

SCRIPT = """async () => {
  const start = performance.now(), log = stage => console.log(Math.round(performance.now() - start) + ' ms ' + stage);
  const {Wllama} = await import('/engine.js');
  const {models, exportModelManifest, sha256Hex, createSystemOneAdapter, createWllamaEngineFactory} =
    await import('/app/index.mjs');
  const spec = (await exportModelManifest(models)).models.find(m => m.id === 'd1-omni-600m');
  const data = new Uint8Array(await (await fetch('/model.gguf')).arrayBuffer());
  if (await sha256Hex(data) !== spec.sha256) throw new Error('Unexpected model file');
  const adapter = createSystemOneAdapter({
    engineFactory: createWllamaEngineFactory({Wllama, wasmUrl: '/wllama.wasm'}),
  });
  await adapter.open({...spec, data});
  log('model loaded');
  const base = ['Turn on the MX Master mouse', 'Turn on the Keychron K3 keyboard',
    'Turn off the MX Master mouse', 'Turn off the Keychron K3 keyboard'];
  const results = [];
  for (const [prompt, expected] of [
    ['turn on the Keychron keyboard', base[1]],
    ['turn off the MX Master mouse', base[2]],
    ['enable MX Master', base[0]],
    ['what is the weather in Gdansk', null],
  ]) results.push({prompt, expected, ...await adapter.choose(prompt, base)});
  log('4 decisions');
  await adapter.close();
  return {results};
}"""


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript"}

    def log_message(self, *args):
        pass


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("archive", type=Path)
    cli.add_argument("model", type=Path)
    args = cli.parse_args()
    digest = hashlib.sha512(args.archive.read_bytes()).digest()
    if base64.b64encode(digest).decode() != INTEGRITY:
        raise SystemExit("Unexpected wllama archive")
    with tempfile.TemporaryDirectory() as tmp:
        site = Path(tmp)
        (site / "index.html").write_text("<!doctype html><title>System One</title>")
        shutil.copytree(APP, site / "app", ignore=shutil.ignore_patterns("__pycache__"))
        (site / "model.gguf").symlink_to(args.model.resolve())
        with tarfile.open(args.archive) as tgz:
            for name, member in (("engine.js", "index.js"), ("wllama.wasm", "wasm/wllama.wasm")):
                (site / name).write_bytes(tgz.extractfile("package/esm/" + member).read())
        server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=tmp))
        Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as p:
            browser = p.chromium.launch(channel="chrome")
            page = browser.new_page()
            page.on("console", lambda message: print(message.text, flush=True))
            page.goto(f"http://127.0.0.1:{server.server_port}/")
            report = page.evaluate(SCRIPT)
            browser.close()
        server.shutdown()
    print(json.dumps(report, indent=2))
    for row in report["results"]:
        assert row["choice"] == row["expected"], row
    print("PASS real d1-omni-600m decisions in Chrome")


if __name__ == "__main__":
    main()
