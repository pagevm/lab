import {test} from "node:test";
import assert from "node:assert/strict";
import {models} from "../app/models.mjs";
import {selection,validateAddress} from "../app/remote.mjs";
import {LIMIT} from "../app/gguf.mjs";

test("every catalog key has a bounded, pinned GGUF under 500 MB",()=>{
  assert.equal(new Set(models.map(m=>m.id)).size,models.length);
  assert.ok(new Set(models.map(m=>new URL(m.url).host)).size>=2);
  const d1=models.find(m=>m.id==="d1-omni-600m");
  assert.ok(d1 && d1.decision===true && d1.size<=500_000_000);
  for (const id of ["granite4-h-350m","lfm2-350m-math","qwen3guard-06b"]) {
    const item=models.find(m=>m.id===id);
    assert.ok(item && item.routing===true && item.size<=500_000_000, id);
  }
  for (const m of models) {
    assert.match(m.id,/^[a-z0-9-]+$/);
    assert.match(m.sha256,/^[a-f0-9]{64}$/);
    assert.ok(m.quant && m.license);
    assert.ok(m.size>24 && m.size<=500_000_000 && m.size<=LIMIT);
    assert.deepEqual(selection(m.url,"",models),{url:m.url,size:m.size,sha256:m.sha256});
    assert.throws(()=>selection(m.url,"0".repeat(64),models),/katalogowego/);
  }
});
test("reject non-public addresses and credentials before opening a frame",()=>{
  for (const url of ["https://localhost/a.gguf","file:///tmp/a.gguf","https://127.1/a.gguf",
    "https://[::1]/a.gguf","https://lab.pagevm.com/a.gguf","https://lab.onitok.com/a.gguf","https://u:p@public.org/a.gguf",
    "https://lan.local/a.gguf","https://example.net:8443/a.gguf","http://example.org/a.gguf",
    "https://example.org/a.gguf?secret=1","https://example.org/a.gguf#token","https://example.org/page"]) {
    assert.throws(()=>validateAddress(url),url);
  }
});
test("canonical HF links keep digest, other domains keep their own paths",()=>{
  const known=models[0];
  const url=known.url.replace("/resolve/","/blob/")+"?download=true";
  assert.equal(selection(url,"",models).sha256,known.sha256);
  const external="https://models.example.org/blob/test.GGUF";
  assert.equal(validateAddress(external).href,external);
  assert.equal(selection(external,"A".repeat(64),models).sha256,"a".repeat(64));
  assert.throws(()=>selection(external,"bad",models),/64/);
});
