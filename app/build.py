"""Build the standalone web client with a verified copy of wllama, no npm scripts."""

import argparse
import base64
import hashlib
import io
import tarfile
import urllib.request
from pathlib import Path

HERE = Path(__file__).parent
PACKAGE = "https://registry.npmjs.org/@wllama/wllama/-/wllama-2.4.0.tgz"
INTEGRITY = "KuVHeTUXcqHF01d85q3nWaRSVLpszULNGjO+nx4cyZ8sBjZvKSMViWNCfcs/1w2bqjyegERJzWsrdQSHSEoSlQ=="


def build(dest, archive=None):
    if archive:
        data = archive.read_bytes()
    else:
        with urllib.request.urlopen(PACKAGE, timeout=60) as response:
            data = response.read(5000000)
    if base64.b64encode(hashlib.sha512(data).digest()).decode() != INTEGRITY:
        raise ValueError("Unexpected wllama archive")
    dest.mkdir(parents=True, exist_ok=False)
    for name in (
        "index.html",
        "lab.css",
        "lab.js",
        "gguf.mjs",
        "licenses.txt",
        "icon.svg",
    ):
        content = (HERE / name).read_bytes()
        if name == "index.html":
            icon = base64.b64encode((HERE / "icon.svg").read_bytes())
            content = content.replace(
                b'href="icon.svg"', b'href="data:image/svg+xml;base64,' + icon + b'"'
            )
        (dest / name.replace(".mjs", ".js")).write_bytes(content)
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tgz:
        engine = tgz.extractfile("package/esm/index.js").read()
        wasm = tgz.extractfile("package/esm/single-thread/wllama.wasm").read()
    (dest / "engine.js").write_bytes(engine)
    # Embed the binary so that the engine requires no network after page load.
    (dest / "runtime.js").write_bytes(
        b'export const binary = "' + base64.b64encode(wasm) + b'";\n'
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("destination", type=Path)
    cli.add_argument("--archive", type=Path)
    args = cli.parse_args()
    build(args.destination, args.archive)
