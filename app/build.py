"""Build the standalone web client with a verified copy of wllama, no npm scripts."""

import argparse
import base64
import gzip
import hashlib
import io
import tarfile
import urllib.request
from pathlib import Path

HERE = Path(__file__).parent
PACKAGE = "https://registry.npmjs.org/@wllama/wllama/-/wllama-4.1.0.tgz"
INTEGRITY = "xth8DsL5/pxqZXf48TiY7Y+kRz/mmpxe8DMwuxeid8Mbzj5NoymuLVk4NpAlHxg2R8eD3bcFJv/IIVqGlF8HxQ=="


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
        "importer.html",
        "transfer.js",
        "models.mjs",
        "remote.mjs",
        "gguf.mjs",
        "experiments.mjs",
        "scope.mjs",
        "compute.mjs",
        "licenses.txt",
        "icon.svg",
        "comparison.png",
    ):
        content = (HERE / name).read_bytes()
        if name == "experiments.mjs":
            content = content.replace(b"./scope.mjs", b"./scope.js")
        if name == "index.html":
            icon = base64.b64encode((HERE / "icon.svg").read_bytes())
            content = content.replace(
                b'href="icon.svg"', b'href="data:image/svg+xml;base64,' + icon + b'"'
            )
        (dest / name.replace(".mjs", ".js")).write_bytes(content)
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tgz:
        engine = tgz.extractfile("package/esm/index.js").read()
        wasm = tgz.extractfile("package/esm/wasm/wllama.wasm").read()
    (dest / "engine.js").write_bytes(engine)
    # Embed the binary so that the engine requires no network after page load.
    (dest / "runtime.js").write_bytes(
        b'export const binary = "'
        + base64.b64encode(gzip.compress(wasm, compresslevel=6, mtime=0))
        + b'";\n'
    )


def build_catalog(dest):
    """Emit only the independent static catalog. Model files stay with their publishers."""
    dest.mkdir(parents=True, exist_ok=False)
    for name in ("index.html", "catalog.js", "download.css"):
        (dest / name).write_bytes((HERE / "download" / name).read_bytes())
    (dest / "models.js").write_bytes((HERE / "models.mjs").read_bytes())
    (dest / "icon.svg").write_bytes((HERE / "icon.svg").read_bytes())


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("destination", type=Path)
    cli.add_argument("--archive", type=Path)
    cli.add_argument(
        "--catalog", type=Path, help="Separate download.pagevm.com directory"
    )
    args = cli.parse_args()
    build(args.destination, args.archive)

    if args.catalog:
        build_catalog(args.catalog)
