import {test} from "node:test";
import assert from "node:assert/strict";
import {fragments,retrieve,prepare,notes,projectStore} from "../app/experiments.mjs";
import {allocation} from "../app/compute.mjs";

test("local ranking handles Unicode and stable ties",()=>{
  const text="  \r\nKawa i herbata\r\nŻółty rower\nŻółty rower\n";
  const ranked=retrieve(text,"ŻÓŁTY żółty".normalize("NFD"));
  assert.deepEqual(ranked.map(x=>x.number),[2,3]);
  assert.equal(ranked[0].score,retrieve(text,"Żółty")[0].score);
  assert.equal(retrieve("blue house\nblue bird\npurple bird","purple bird")[0].number,3);
  assert.deepEqual(retrieve(text,"..."),[]);
});
test("bounded document and windows preserve surrogate pairs",()=>{
  const value="a".repeat(479)+"🚲b";
  assert.equal(fragments(value).join(""),value);
  assert.equal(fragments(value)[0].length,479);
  assert.throws(()=>fragments("a".repeat(65537)),/65 536/);
  assert.throws(()=>fragments("a\n".repeat(257)),/256/);
});
test("only the chosen fragment is passed to the engine",()=>{
  const text="Hidden private line\nBicycle R-17";
  const {input,source}=prepare("Bicycle?",text,true);
  assert.equal(source.number,2);
  assert.equal(input,"Source:\nBicycle R-17\n\nQuestion: Bicycle?\nAnswer:");
  assert.deepEqual(prepare("Bicycle?",text,false),{input:"Bicycle?",source:null});
  assert.throws(()=>prepare("bus",text,true),/Brak/);
});
test("comparison calls out confounders",()=>{
  const item={mode:"GGUF",prompt:"p",temperature:0,limit:8};
  assert.match(notes(item,{...item}),/Identyczne/);
  assert.match(notes(item,{...item,source:{content:"x"}}),/kontekst/);
  assert.match(notes(item,{...item,mode:"demo"}),/jednostki/);
  assert.match(notes(item,{...item,prompt:"q"}),/pytania/);
  assert.match(notes(item,{...item,limit:16}),/ustawienia/);
});
test("unavailable storage is reported, not silently replaced",async()=>{
  await assert.rejects(projectStore(null).list(),/IndexedDB/);
});
test("offload claims require both model and compute allocations",()=>{
  const {logger,confirmed}=allocation();
  logger.log("load_tensors: offloaded 31/31 layers to GPU");
  logger.log("load_tensors: CPU model buffer size = 98.87 MiB");
  logger.log("sched_reserve: WebGPU compute buffer size = 1.89 MiB");
  assert.equal(confirmed(),false);
  logger.log("load_tensors: WebGPU0 model buffer size = 0.00 MiB");
  assert.equal(confirmed(),false);
  logger.log("load_tensors: WebGPU0 model buffer size = 98.87 MiB");
  assert.equal(confirmed(),true);
});

import {context, accepts, LOCAL} from "../app/experiments.mjs";
test("scope and service references are exact at each tier",()=>{
  for(const scope of ["scope://d/o/p","scope://d/o/p/w","scope://d/o/p/w/u"]){
    const c=context(scope);
    assert.equal(c.service_ref,scope.replace("scope:", "service:")+"/lab");
    assert.ok(accepts(c,scope));
    assert.ok(!accepts(c,scope+"/else"));
    assert.ok(!accepts({...c,service_ref:c.service_ref+"b"},scope));
  }
  assert.ok(accepts({},LOCAL));
  assert.ok(!accepts({},"scope://d/o/p"));
  for (const uri of ["scope://d/o","scope://d/o/p/pa_user","scope://d/o/p/u/v/z","scope://d/o/p ","scope://d/o/sk-test","scope://d/o/p//u"])
    assert.throws(()=>context(uri));
});
