import assert from "node:assert/strict";
import test from "node:test";
import { inspect, sample, simulate, LIMIT } from "../app/gguf.mjs";

function file({size=4, type=0, offset=0, dims=1, headerSize=32}={}) {
  const b=new ArrayBuffer(112), d=new DataView(b);
  d.setUint32(0,0x46554747,true);
  d.setUint32(4,3,true);
  d.setUint32(8,1,true);
  d.setUint32(24,1,true);
  d.setUint8(headerSize,65);
  d.setUint32(33,dims,true);
  d.setUint32(37,size,true);
  d.setUint32(45,type,true);
  d.setUint32(49,offset,true);
  [-1,0,0.5,1].forEach((v,i)=>d.setFloat32(64+4*i,v,true));
  return new Blob([b]);
}
test("aligned GGUF v3 with one F32 tensor",async()=>{
  const f=file(), info=await inspect(f), t=info.tensors[0];
  assert.equal(t.id,"A");
  assert.equal(info.decision,false);
  assert.equal(info.decisionType,"");
  assert.deepEqual(t.shape,[4]);
  assert.deepEqual(Array.from(await sample(f,t)),[-1,0,.5,1]);
  await assert.rejects(sample(f,t,1));
});
test("inspect detects System One decision.type metadata",async()=>{
  const encoder=new TextEncoder();
  const key=encoder.encode("lfm2.decision.type"), val=encoder.encode("lfm2-d1-omni");
  const b=new ArrayBuffer(144), d=new DataView(b), u8=new Uint8Array(b);
  d.setUint32(0,0x46554747,true); d.setUint32(4,3,true);
  d.setUint32(8,1,true); d.setUint32(16,1,true);
  let p=24;
  d.setUint32(p,key.length,true); p+=8; u8.set(key,p); p+=key.length;
  d.setUint32(p,8,true); p+=4;
  d.setUint32(p,val.length,true); p+=8; u8.set(val,p); p+=val.length;
  d.setUint32(p,1,true); p+=8; u8[p++]=65;
  d.setUint32(p,1,true); p+=4; d.setUint32(p,4,true); p+=8;
  d.setUint32(p,0,true); p+=4; d.setUint32(p,0,true);
  const info=await inspect(new Blob([b]));
  assert.equal(info.decision,true);
  assert.equal(info.decisionType,"lfm2-d1-omni");
});
test("reject malformed inputs before loading WASM",async()=>{
  for (const f of [file({size:0}),file({type:777}),file({dims:8}),file({offset:1}),
    file({size:10000}),file({type:8}),new Blob(["GGUF"]),{size:LIMIT+1}]) {
    await assert.rejects(inspect(f));
  }
});
test("precision changes a copy, zero scale is well defined",()=>{
  const raw=new Float32Array([-1,.5,1]);
  assert.equal(simulate(raw,0).error,0);
  assert.equal(simulate(new Float32Array([0,0]),4).error,0);
  assert.ok(simulate(raw,4).error>simulate(raw,8).error);
  assert.equal(raw[1],.5);
});
test("known block coefficients and signed scales",async()=>{
  for(const [format,block,bytes,expected] of [
    ["F16",1,2,1],["BF16",1,2,1],["Q4_0",32,18,-8],["Q5_0",32,22,-16],
    ["Q8_0",32,34,-1],["Q4_K",256,144,6],["Q6_K",256,210,-32]]) {
    const data=new Uint8Array(bytes);
    new DataView(data.buffer).setUint16(format==="Q6_K"?208:0,format==="BF16"?0x3f80:0x3c00,true);
    if(format==="Q4_K"){data[4]=2;data[16]=3;}
    if(format==="Q6_K"){data[192]=1;data[1]=0x7c;}
    if(format==="Q8_0")data[2]=255;
    const values=await sample(new Blob([data]),{format,block,bytes,total:block,offset:0});
    assert.equal(values[0],expected,format);
  }
});
