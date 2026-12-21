import {Wllama} from "./engine.js";
import {binary} from "./runtime.js";
import {models} from "./models.js";
import {selection} from "./remote.js";
import {inspect, sample, simulate, LIMIT} from "./gguf.js";

import {DOCUMENT_LIMIT, prepare, projectStore, notes, context, accepts, LOCAL} from "./experiments.js";
import {adapter, allocation, sampleDevice} from "./compute.js";

let active=LOCAL, libraryRevision=0;
let documentText="",rag=false,device=null,requested="cpu",draw=0;
const el = id => document.getElementById(id);
const text = (id, value) => { el(id).textContent = value; };
const format = (n, digits=2) => n.toFixed(digits).replace(".", ",");
const wait = ms => new Promise(resolve=>setTimeout(resolve, ms));
const plots = ["matrix", "timing"].map(id=>el(id).getContext("2d"));
const runs = [];
const DECISION_EXAMPLE = JSON.stringify({
  state: "Klient zgłasza podwójne obciążenie karty w tym miesiącu i prosi o zwrot jednej płatności.",
  questions: {
    zwrot: {type: "noul", instructions: "Czy klient prosi o zwrot środków?"},
    zespol: {type: "choice", instructions: "Który zespół powinien obsłużyć zgłoszenie?", criteria: {platnosci: "Rozliczenia i zwroty", wsparcie: "Błędy aplikacji", bezpieczenstwo: "Podejrzenie nadużycia"}},
    pilnosc: {type: "score", instructions: "Jak pilna jest sprawa?", criteria: ["Może poczekać", "Na dziś", "Blokuje klienta teraz"]}
  }
}, null, 2);
const DECISION_PRESETS = {
  refund: DECISION_EXAMPLE,
  moderation: JSON.stringify({
    state: "Wiadomość e-mail: Pilnie potwierdź dane karty na stronie pomoc-logowanie.example pod groźbą blokady konta.",
    questions: {
      naruszenie: {type: "noul", instructions: "Czy wiadomość zawiera próbę wyłudzenia lub naruszenie zasad?"},
      kategoria: {type: "choice", instructions: "Jaka jest kategoria treści?", criteria: {bezpieczne: "Zwykła korespondencja", phishing: "Wyłudzenie lub podejrzany link", dane_wrazliwe: "Prośba o dane wrażliwe"}},
      ryzyko: {type: "score", instructions: "Jaki jest poziom ryzyka?", criteria: ["Niskie", "Średnie", "Krytyczne"]}
    }
  }, null, 2),
  b2b: JSON.stringify({
    state: "Firma produkcyjna (120 stanowisk) szuka lokalnego wdrożenia LLM za firmowym routerem z fakturą VAT i SLA od przyszłego kwartału.",
    questions: {
      gotowy_zakup: {type: "noul", instructions: "Czy zapytanie ma konkretny budżet lub potrzebę wdrożeniową?"},
      dzial: {type: "choice", instructions: "Do którego działu skierować lead?", criteria: {sprzedaz: "Oferta i wycena B2B", wdrozenie: "Architektura i wdrożenie on-premise", ksiegowosc: "Rozliczenia i faktury"}},
      priorytet: {type: "score", instructions: "Jaki jest priorytet kontaktu?", criteria: ["Standard", "Wysoki", "Natychmiast"]}
    }
  }, null, 2)
};
function buildDecisionPayload(raw, source) {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.questions && typeof parsed.questions === "object" && !Array.isArray(parsed.questions)) {
      let state = typeof parsed.state === "string" ? parsed.state : (parsed.state == null ? "" : JSON.stringify(parsed.state));
      if (source) state = state ? source.content + "\n\n" + state : source.content;
      return {state, questions: parsed.questions};
    }
  } catch { /* Treat non-JSON input as plain state with default questions. */ }
  return {
    state: source ? source.content + "\n\n" + raw : raw,
    questions: {
      wymagana_akcja: {type: "noul", instructions: "Czy tekst wymaga pilnej reakcji lub decyzji?"},
      wydzwiek: {type: "choice", instructions: "Jaki jest wydźwięk wypowiedzi?", criteria: {pozytywny: "Pozytywny", neutralny: "Neutralny", negatywny: "Negatywny lub problemowy"}},
      priorytet: {type: "score", instructions: "Jaki jest priorytet?", criteria: ["Niski", "Średni", "Wysoki"]}
    }
  };
}
let engine, file, model, busy=false, loading=false, signal, last;
let windowIndex=0, revision=0, weights, cells, columns, rows;
const stages = document.querySelectorAll(".flow span");

function status(message, index=-1) {
  text("phase",message);
  stages.forEach((s,i)=>s.classList.toggle("active",i===index));
}
function error(message="") {
  text("error",message);
  el("error").hidden = !message;
}
function controls() {
  for (const id of ["open","remote","run","prompt","limit","temp","projects","documents","backend"]) el(id).disabled = busy || loading;
  el("compare").disabled = runs.length<2 || busy || loading;
  el("stop").disabled = !busy;
  el("reset").disabled = busy || loading;
  el("save").disabled = !last || busy;
  el("copy").disabled = !last?.answer || busy;
  document.querySelectorAll("#decisionPresets button").forEach(b => { b.disabled = busy || loading; });
}
function download(run) {
  if(!accepts(run,active))return error("Niezgodny zakres próby.");
  const blob = new Blob([JSON.stringify(run,null,2)], {type:"application/json"});
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "pagevm-" + run.started.replace(/[:.]/g,"-") + ".json";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}

// A small observable character model for browsers without a GGUF file.
const corpus = ("model językowy przewiduje kolejne znaki. model czyta tekst i wybiera słowo. " +
  "model językowy łączy słowa w zdania. model uczy się z tekstu. model językowy działa lokalnie. " +
  "model językowy potrafi układać słowa. próbka wag pokazuje liczby. ").repeat(2);
const alphabet = [...new Set(corpus)];
const transitions = new Map();
for (let i=2;i<corpus.length;i++) {
  for (const context of [corpus.slice(i-2,i),corpus[i-1],""]) {
    if (!transitions.has(context)) transitions.set(context,new Float32Array(alphabet.length));
    transitions.get(context)[alphabet.indexOf(corpus[i])]++;
  }
}
function nextCharacter(input,temperature) {
  const tail = input.toLowerCase();
  const counts = transitions.get(tail.slice(-2)) || transitions.get(tail.slice(-1)) || transitions.get("");
  if (!temperature) return alphabet[counts.indexOf(Math.max(...counts))];
  const chance = counts.map(c=>(c/Math.max(...counts))**(1/temperature));
  let r = Math.random()*chance.reduce((a,b)=>a+b,0);
  return alphabet[chance.findIndex(c=>(r-=c)<0)] || " ";
}
const demo = Float32Array.from([...transitions].filter(([key])=>key.length===2)
  .flatMap(([,a])=>Array.from(a,x=>x/a.reduce((s,n)=>s+n,0))));
let provenance=null;
function showDemo() {
  provenance=null;
  device?.close();device=null;requested="cpu";
  const t = {id:"Prawdopodobieństwa znaków",format:"F32",shape:[alphabet.length,demo.length/alphabet.length],total:demo.length};
  model={name:"Model demonstracyjny",tensors:[t]};
  text("model",model.name);
  text("meta","Model znakowy · bez pliku · lub upuść GGUF do 768 MiB");
  text("load","● Gotowy do próby");
  text("device","CPU");
  text("limitLabel","Limit znaków");
  text("mode","Demo · celowe opóźnienie 55 ms");
  text("units","znaków");
  text("rate","znaków/s");
  el("decisionPresets").hidden = true;
  setTensors();
}
function setTensors() {
  el("tensor").replaceChildren(...model.tensors.map((t,i)=>new Option(t.id+" · "+t.format,i)));
  const preferred = model.tensors.findIndex(t=>t.id==="token_embd.weight");
  el("tensor").selectedIndex = Math.max(0,preferred);
  windowIndex = 0;
  refresh();
}
async function refresh() {
  const sequence = ++revision;
  cells=weights=null;
  const t=model.tensors[Number(el("tensor").value)];
  const pages=Math.ceil(t.total/2048);
  text("shape",t.shape.join(" × "));
  el("prev").disabled = !windowIndex;
  el("next").disabled = windowIndex>=pages-1;
  text("page",(windowIndex+1)+" / "+pages);
  try {
    const data=file ? await sample(file,t,windowIndex) : demo.slice(windowIndex*2048,windowIndex*2048+2048);
    if (sequence!==revision) return;
    weights=data;
    paint();
  } catch {
    if (sequence!==revision) return;
    weights=cells=null;
    plots[0].clearRect(0,0,960,260);
    text("range","Błąd odczytu próbki");
    text("rmse","—");
  }
}
async function paint() {
  const seq=++draw;
  if (!weights) return;
  const bits=Number(el("bits").value);
  let {rounded,peak,error:rmse}=simulate(weights,bits);
  let used=false;
  if (device && bits && peak) {
    try {
      const result=await device.calculate(weights,peak/(2**(bits-1)-1));
      if (seq!==draw || !weights) return;
      if (result.every((x,i)=>Math.abs(x-rounded[i])<=peak*1e-6)) {
        rounded=result;
        rmse=Math.sqrt(result.reduce((sum,x,i)=>sum+(x-weights[i])**2,0)/result.length);
        used=true;
      }
    } catch { /* The CPU reference remains valid after device loss. */ }
  }
  if (seq!==draw || !weights) return;
  text("mapDevice",bits ? (used?"WebGPU":"CPU") : "");
  cells=rounded;
  columns=Math.min(64,cells.length);
  rows=Math.ceil(cells.length/columns);
  const ctx=plots[0], dx=960/columns,dy=260/rows;
  ctx.clearRect(0,0,960,260);
  cells.forEach((v,i)=>{
    const a=peak?Math.sqrt(Math.abs(v)/peak):0;
    ctx.fillStyle = v<0 ? "rgb(36,"+(59+a*161)+","+(68+a*161)+")"
      : "rgb("+(36+a*153)+","+(59+a*188)+","+(68+a*43)+")";
    ctx.fillRect(i%columns*dx,Math.floor(i/columns)*dy,dx-1.6,dy-1.5);
  });
  text("range",format(Math.min(...cells),4)+" … "+format(Math.max(...cells),4));
  text("rmse","RMSE "+format(rmse,6));
}
el("matrix").onpointermove = event=>{
  if (!cells) return;
  const bounds=event.target.getBoundingClientRect();
  const i=Math.floor((event.clientY-bounds.top)*rows/bounds.height)*columns+
    Math.floor((event.clientX-bounds.left)*columns/bounds.width);
  if (i>=0 && i<cells.length) text("range","#"+(i+windowIndex*2048)+"  "+format(weights[i],5)+" → "+format(cells[i],5));
};
el("matrix").onpointerleave=()=>{
  if (cells) text("range",format(Math.min(...cells),4)+" … "+format(Math.max(...cells),4));
};
el("tensor").onchange=()=>{windowIndex=0;refresh();};
el("prev").onclick=()=>{windowIndex--;refresh();};
el("next").onclick=()=>{windowIndex++;refresh();};
el("bits").onchange=paint;
el("temp").oninput=()=>text("tempOut",format(Number(el("temp").value),1));

function graph(times) {
  const c=plots[1], max=Math.max(1,...times);
  c.clearRect(0,0,980,116);
  c.fillStyle="#304145";
  for(let i=0;i<116;i+=38) c.fillRect(0,i,980,2);
  const width=980/Math.max(32,times.length);
  times.forEach((ms,i)=>{
    const h=Math.max(3,110*ms/max);
    c.fillStyle=i===times.length-1 ? "#b9f667" : "#62cab9";
    c.fillRect(i*width,116-h,width-2,h);
  });
  text("timingLabel",times.length ? "Czas kroku · ostatni "+format(times.at(-1),1)+" ms · maks. "+format(max,1)+" ms"
    : "Wykres czasu między kolejnymi krokami · ms");
}
function clearOutput() {
  last=null;
  text("num",0); text("speed","—"); text("duration","0,00"); text("prefix","");
  text("completion","Naciśnij „Generuj”, aby obserwować wynik na żywo.");
  el("completion").classList.remove("live");
  graph([]);
}
const noop=()=>{};
async function openFile(input,originInfo=null) {
  if (!input || busy || loading || document.querySelector("dialog[open]")) return;
  loading=true;
  controls();error();status("Odczyt",0);
  text("load","Czytam nagłówek…");
  let next,parsed;
  try {
    try {parsed=await inspect(input);}
    catch(e) {error(e.message);text("load","Zachowano poprzedni model");status("Gotowy");return;}
    const old=engine;
    engine=file=null;
    clearOutput();
    if (old) await old.exit().catch(noop);
    device?.close();device=null;
    requested=el("backend").value;
    const gpu=requested==="gpu" && !!(await adapter().catch(noop));
    text("load",gpu?"Sprawdzam WebGPU…":"Ładuję do WebAssembly…");
    const bytes=Uint8Array.from(atob(binary),c=>c.charCodeAt(0));
    const wasm=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    const url=URL.createObjectURL(new Blob([wasm],{type:"application/wasm"}));
    async function start(useGPU) {
      const buffers=allocation();
      next=new Wllama({default:url},{logger:buffers.logger});
      next.setCompat(null);
      const loadOpts=parsed.decision
        ? {n_ctx:2048,n_batch:2048,n_ubatch:2048,n_threads:1,n_parallel:1,n_gpu_layers:useGPU?999:0,seed:42}
        : {n_ctx:512,n_batch:64,n_threads:1,n_parallel:1,n_gpu_layers:useGPU?999:0,seed:42};
      await next.loadModel([input],loadOpts);
      return useGPU && buffers.confirmed();
    }
    let offloaded=false;
    try {
      if (gpu) {
        offloaded=await start(true).catch(()=>false);
        if (!offloaded) await next?.exit().catch(noop);
        device=await sampleDevice().catch(()=>null);
      }
      if (!offloaded) await start(false);
    } finally {URL.revokeObjectURL(url);}
    engine=next; file=input; provenance=originInfo; model=parsed;
    text("model",model.name==="GGUF" ? file.name : model.name);
    text("meta",[model.architecture,model.decisionType,format(file.size/1048576,1)+" MiB",model.tensors.length+" tensorów","GGUF v3",provenance?.host,provenance && (provenance.verified?"SHA-256 ✓":"bez weryfikacji SHA-256")].filter(Boolean).join(" · "));
    text("load",requested==="gpu" && !offloaded ? "Brak potwierdzenia WebGPU · generuje CPU" : "● Załadowano lokalnie");
    text("device",offloaded?"WASM · WebGPU":"WASM · CPU");
    if (model.decision) {
      el("decisionPresets").hidden = false;
      text("mode","GGUF · System One (decyzyjny)");text("units","pytań");text("rate","pytań/s");
      text("limitLabel","Tryb decyzyjny");
      if (!rag) {
        text("question","Stan i pytania JSON (System One) lub tekst");
        if (el("prompt").value==="Model językowy" || el("prompt").value==="The capital of France is") el("prompt").value=DECISION_EXAMPLE;
      }
    } else {
      el("decisionPresets").hidden = true;
      text("mode","GGUF · kontekst 512");text("units","tokenów");text("rate","tokenów/s");
      text("limitLabel","Limit tokenów");
      if (!rag) {
        text("question","Początek tekstu");
        if (el("prompt").value==="Model językowy") el("prompt").value="The capital of France is";
      }
    }
    setTensors();
  } catch {
    if (next) await next.exit().catch(noop);
    file=engine=null;
    showDemo();
    error("Silnik nie otworzył modelu. Sprawdź architekturę, dostępną pamięć i obsługę WebAssembly SIMD.");
  } finally {loading=false;controls();status("Gotowy");}
}
async function generate() {
  if (busy || loading) return;
  const prompt=el("prompt").value;
  if (!prompt.trim()) return error("Wpisz początek tekstu.");
  if (rag && !engine) return error("Do generowania z RAG otwórz plik GGUF.");
  let prepared;
  try { prepared=prepare(prompt,documentText,rag); } catch(e) {return error(e.message);}
  const {input,source}=prepared;
  const temperature=Number(el("temp").value),limit=Number(el("limit").value);
  busy=true;signal=new AbortController();
  clearOutput();controls();error();status("Wejście",0);
  text("prefix",prompt+(source?"\n":""));text("completion","");
  el("completion").classList.add("live");
  el("cursor").hidden=false;
  const run={...context(active),started:new Date().toISOString(),model:el("model").textContent,mode:file?"GGUF":"demo",
    filename:file?.name,size:file?.size,provenance,requested,backend:el("device").textContent,
    prompt,source,temperature,limit,unit:file?"token":"character",answer:"",intervalMs:[]};
  const start=performance.now();
  let prev=start;
  function tick(value) {
    const now=performance.now();
    run.intervalMs.push(Math.round((now-prev)*100)/100);
    prev=now;run.answer=value;
    text("num",run.intervalMs.length);
    text("speed",format(1000*run.intervalMs.length/Math.max(1,now-start),1));
    text("completion",value);
    el("result").scrollTop=el("result").scrollHeight;
    graph(run.intervalMs);
  }
  const clock=setInterval(()=>text("duration",format((performance.now()-start)/1000)),80);
  try {
    if (engine && model?.decision) {
      const payload=buildDecisionPayload(prompt,source);
      status("Ocena decyzji",1);
      const res=await engine.createSystemOne(payload);
      if (!signal.signal.aborted) {
        const qCount=Math.max(1,Object.keys(payload.questions || {}).length);
        run.decision=res;
        run.unit="decision";
        run.usage={completion_tokens:qCount};
        tick(JSON.stringify(res,null,2));
      }
    } else if (engine) {
      const tokens=await engine.tokenize(input,{addSpecial:true});
      if (tokens.length+limit>512) throw new RangeError();
      if (!signal.signal.aborted) {
        status("Generowanie",1);
        await engine.createCompletion({prompt:input,temperature,max_tokens:limit,seed:42,stream:true,
          abortSignal:signal.signal,onData:chunk=>{
            const choice=chunk.choices?.[0];
            if (choice?.finish_reason===null && !signal.signal.aborted) tick(run.answer+choice.text);
            if (chunk.usage) run.usage=chunk.usage;
          }});
      }
    } else {
      status("Generowanie",1);
      for(let i=0;i<limit;i++) {
        await wait(55);
        if (signal.signal.aborted) break;
        tick(run.answer+nextCharacter(prompt+run.answer,temperature));
      }
    }
    run.state=signal.signal.aborted?"stopped":"done";
    status(run.state==="done"?"Zakończono":"Zatrzymano",2);
    if (!run.answer) text("completion",run.state==="stopped"?" [zatrzymano]":" [koniec sekwencji]");
  } catch(e) {
    if (signal.signal.aborted) {run.state="stopped";status("Zatrzymano");}
    else {
      error(e instanceof RangeError ? "Limit kontekstu to 512 tokenów. Skróć tekst lub zmniejsz limit." :
        (model?.decision && e?.message ? e.message : "Nie udało się dokończyć generacji. Spróbuj krótszego tekstu lub innego modelu."));
      status("Błąd");
      return;
    }
  } finally {
    clearInterval(clock);
    run.durationMs=Math.round(performance.now()-start);
    run.count=run.usage?.completion_tokens ?? run.intervalMs.length;
    text("num",run.count);
    text("speed",format(1000*run.count/Math.max(1,run.durationMs),1));
    text("duration",format(run.durationMs/1000));
    el("cursor").hidden=true;
    busy=false;controls();
  }
  last=run;
  runs.unshift(run);runs.splice(12);
  text("count",runs.length);controls();
}
el("history").onclick=()=>{
  const list=el("list");
  list.replaceChildren();
  if (!runs.length) text("list","Wykonaj pierwszą próbę. Historia zostaje tylko w tej karcie.");
  for(const item of runs) {
    const row=document.createElement("article");
    const head=document.createElement("strong"),body=document.createElement("p"),save=document.createElement("button");
    head.textContent=item.model+" · T "+format(item.temperature,1)+" · "+item.count+"/"+item.limit+" · "+(item.state==="done"?"zakończono":"zatrzymano");
    body.textContent=transcript(item);
    save.textContent="Pobierz JSON ↓";save.onclick=()=>download(item);
    row.append(head,body,save);list.append(row);
  }
  el("runs").showModal();
};
el("run").onclick=generate;
el("stop").onclick=()=>signal?.abort();
el("save").onclick=()=>download(last);
el("open").onclick=()=>el("file").click();
el("file").onchange=event=>{const f=event.target.files[0];event.target.value="";openFile(f);};
document.ondragover=e=>e.preventDefault();
document.ondrop=e=>{e.preventDefault();openFile(e.dataTransfer.files[0]);};
el("help").onclick=()=>{el("instructions").showModal();el("instructions").scrollTop=0;};
el("weightsHelp").onclick=()=>{el("instructions").showModal();el("simulation").scrollIntoView();};
document.querySelectorAll("[data-close]").forEach(b=>b.onclick=()=>b.closest("dialog").close());
el("reset").onclick=()=>reset();
async function reset(){
  if (busy || loading) return;
  loading=true;
  const old=engine;
  engine=file=null;
  runs.length=0;
  documentText="";rag=false;
  el("backend").value="cpu";
  for (const id of ["projectName","corpus","query"]) el(id).value="";
  for (const id of ["first","second","left","right","ranking","best","catalog","notice"]) el(id).replaceChildren();
  text("workspace",active);
  el("list").replaceChildren();
  text("count",0);
  el("prompt").value="Model językowy";
  el("limit").value="32";
  el("bits").value="0";
  el("temp").value="0.7";
  el("temp").oninput();
  clearOutput(); error(); showDemo(); preview(); controls();
  if (old) await old.exit().catch(noop);
  loading=false;
  controls();status("Gotowy");
};
el("copy").onclick=async()=>{
  try {await navigator.clipboard.writeText(last.answer);text("copy","Skopiowano");}
  catch {error("Zaznacz tekst wyniku i skopiuj go ręcznie.");}
  setTimeout(()=>text("copy","Kopiuj"),1800);
};

function describe(source) {
  return "Fragment "+source.number+" · BM25 "+format(source.score);
}
function preview() {
  text("ragState",rag?"wł.":"wył.");
  text("question",rag?"Pytanie do źródła":(model?.decision?"Stan i pytania JSON (System One) lub tekst":"Początek tekstu"));
  el("match").hidden=!rag;
  text("excerpt","");text("matchLabel","");
  if (!rag) return;
  try {
    const {source}=prepare(el("prompt").value,documentText,true);
    text("matchLabel",describe(source));
    text("excerpt",source.content);
  } catch(e) {text("matchLabel",e.message);}
}
function rank() {
  text("best","");
  el("use").disabled=true;
  try {
    const {source}=prepare(el("query").value,el("corpus").value,true);
    text("ranking",describe(source));
    text("best",source.content);
    el("use").disabled=false;
  } catch(e) {text("ranking",e.message);}
}
el("documents").onclick=()=>{
  el("corpus").value=documentText;
  el("query").value=el("prompt").value;
  rank();el("sources").showModal();
};
el("example").onclick=()=>{
  el("corpus").value="The purple bicycle has the code R-17.\nThe green bicycle has the code R-22.\nThe car is parked outside.";
  el("query").value="What is the code of the purple bicycle?";
  rank();
};
el("prompt").oninput=preview;
el("query").oninput=el("corpus").oninput=rank;
el("import").onclick=()=>el("docFile").click();
el("docFile").onchange=async e=>{
  const doc=e.target.files[0];
  e.target.value="";
  if (!doc) return;
  try {
    if (doc.size>DOCUMENT_LIMIT || !/\.(txt|md)$/i.test(doc.name)) throw new Error();
    const value=new TextDecoder("utf-8",{fatal:true}).decode(await doc.arrayBuffer());
    if (value.includes("\0")) throw new Error();
    if (!el("sources").open) return;
    el("corpus").value=value;
    rank();
  } catch {
    el("use").disabled=true;
    text("ranking","Wybierz tekst UTF-8 w pliku TXT lub MD do 64 KiB.");
    text("best","");
  }
};
function applySource(enable) {
  documentText=el("corpus").value;
  el("prompt").value=el("query").value;
  rag=enable;
  preview();error();el("sources").close();
}
el("use").onclick=()=>applySource(true);
el("plain").onclick=()=>applySource(false);
function transcript(item) {
  return (item.source?describe(item.source)+"\n"+item.source.content+"\n\n":"Bez RAG\n\n")+
    item.prompt+"\n\n"+(item.answer || "Brak tekstu odpowiedzi");
}
function compare(){
  const pair=[runs[el("left").value],runs[el("right").value]];
  text("difference",pair[0]===pair[1]?"Wybierz dwie różne próby.":notes(...pair));
  pair.forEach((item,i)=>{
    const head=document.createElement("strong"),body=document.createElement("p");
    head.textContent=[item.model,item.filename!==item.model && item.filename,item.size && format(item.size/1048576,1)+" MiB",
      item.backend,"T "+format(item.temperature,1),item.count+"/"+item.limit+(item.mode==="demo"?" zn.":" tok."),
      item.durationMs+" ms",item.state==="stopped"?"zatrzymano":""].filter(Boolean).join(" · ");
    body.textContent=transcript(item);
    el(i?"second":"first").replaceChildren(head,body);
  });
}
el("compare").onclick=()=>{
  for (const id of ["left","right"]) {
    el(id).replaceChildren(...runs.map((item,i)=>new Option("#"+(runs.length-i)+" · "+(item.filename || item.model)+(item.source?" · RAG":""),i)));
  }
  el("left").value="1";compare();el("comparison").showModal();
};
el("left").onchange=el("right").onchange=compare;

async function restore(snapshot) {
  if(busy||loading||!accepts(snapshot,active)||!snapshot.runs.every(run=>accepts(run,active)))return;
  if (!confirm("Zastąpić bieżącą sesję zapisaną kopią i zamknąć otwarty model?")) return;
  el("library").close();
  await reset();
  for (const id of ["prompt","limit","temp","backend","bits"]) el(id).value=snapshot[id];
  el("temp").oninput();paint();
  documentText=snapshot.documentText;rag=snapshot.rag;
  preview();runs.push(...snapshot.runs.map(run=>({...run,...context(active)})));text("count",runs.length);
  el("projectName").value=snapshot.name;
  text("workspace",snapshot.name);
  if (snapshot.filename) text("load","Otwórz ponownie "+snapshot.filename);
  controls();
}
el("switchScope").onclick=async()=>{
  if(loading||busy||el("store").disabled)return;
  let next;
  try {next=context(el("scope").value).scope;}
  catch {return text("notice","Użyj scope://domena/organizacja/projekt[/przestrzen[/uzytkownik]].");}
  if(next===active||!confirm("Zamknąć model i wyczyścić niezapisane dane tej sesji?"))return;
  el("library").close();
  await reset();
  active=next;
  text("activeScope",active);
  text("workspace",active);
  el("projects").click();
};
async function library(action) {
  const revision=++libraryRevision;
  el("store").disabled=true;
  text("notice","");el("catalog").replaceChildren();
  try {
    const db=projectStore(window.indexedDB,active);
    if (action) await action(db);
    const snapshots=await db.list();
    if(revision!==libraryRevision||!el("library").open)return;
    if (!snapshots.length) text("notice","Brak zapisanych projektów.");
    for (const snapshot of snapshots.sort((a,b)=>b.created-a.created)) {
      const row=document.createElement("article");
      const title=document.createElement("strong"),details=document.createElement("p");
      title.textContent=snapshot.name;
      details.textContent=new Date(snapshot.created).toLocaleString("pl")+" · prób "+snapshot.runs.length;
      const load=document.createElement("button"),remove=document.createElement("button");
      load.textContent="Otwórz";load.onclick=()=>restore(snapshot);
      remove.textContent="Usuń";
      remove.onclick=()=>{
        if (accepts(snapshot,active) && confirm("Usunąć zapis „"+snapshot.name+"” z tej przeglądarki?")) library(db=>db.remove(snapshot.id));
      };
      row.append(title,details,load,remove);
      el("catalog").append(row);
    }
  } catch {text("notice","Baza IndexedDB niedostępna lub pełna. Sprawdź ustawienia przeglądarki.");}
  finally {if(revision===libraryRevision) el("store").disabled=false;}
}
el("projects").onclick=()=>{el("scope").value=active;el("library").showModal();library();};
el("library").onclose=()=>{if(!el("library").open){libraryRevision++;el("catalog").replaceChildren();}};
el("store").onclick=()=>{
  const name=el("projectName").value.trim();
  if (!name) return text("notice","Wpisz nazwę projektu.");
  library(async db=>{
    const snapshot={...context(active),id:crypto.randomUUID(),name,created:Date.now(),documentText,rag,filename:file?.name,runs:[...runs]};
    for (const id of ["prompt","limit","temp","backend","bits"]) snapshot[id]=el(id).value;
    await db.add(snapshot);
    if (snapshot.scope!==active)return;
    text("workspace",name);
    text("notice","Zapisano kopię w przeglądarce.");
  });
};

const mib=n=>format(n/1048576,1)+" MiB";
for (const m of models) {
  el("provider").add(new Option(m.name+" · "+m.provider+" · "+mib(m.size),m.id));
}
let pending;
function configure() {
  const item=models.find(m=>m.id===el("provider").value);
  el("address").value=item?.url || "";
  el("checksum").value=item?.sha256 || "";
  el("address").readOnly=el("checksum").readOnly=!!item;
  validateSource();
}
function validateSource() {
  el("fetchModel").disabled=true;
  text("network","");
  text("destination","");
  if (!el("address").value.trim()) return;
  try {
    const data=selection(el("address").value,el("checksum").value,models);
    text("destination",new URL(data.url).host+" · "+(data.size?mib(data.size):"do 768 MiB")+
      (data.sha256?" · sprawdzę SHA-256":" · brak wzorca SHA-256"));
    el("fetchModel").disabled=false;
    return data;
  } catch(e) {text("network",e.message);}
}
function finishTransfer() {
  if (pending) {
    clearTimeout(pending.timer);
    pending.port.close();
    pending.frame.remove();
    pending=null;
  }
  for (const id of ["provider","address","checksum"]) el(id).disabled=false;
  el("meter").hidden=true;
}
function showSources(id="") {
  el("provider").value=id;
  configure();
  el("online").showModal();
}
el("remote").onclick=()=>showSources();
el("provider").onchange=configure;
el("address").oninput=el("checksum").oninput=validateSource;
el("online").onclose=()=>{
  finishTransfer();
  el("address").value=el("checksum").value="";
  text("network","");text("destination","");
};
el("fetchModel").onclick=()=>{
  if (pending) return;
  const data=validateSource();
  if (!data) return;
  const url=new URL(data.url);
  const frame=document.createElement("iframe");
  frame.setAttribute("sandbox","allow-scripts");
  frame.hidden=true;frame.src="importer.html";
  const {port1:port,port2}=new MessageChannel();
  const fail=message=>{
    if (pending?.port!==port) return;
    finishTransfer();validateSource();text("network",message);
  };
  pending={frame,port,timer:setTimeout(()=>fail("Nie można uruchomić pobierania."),20000)};
  for (const id of ["fetchModel","provider","address","checksum"]) el(id).disabled=true;
  text("network","Łączenie z "+url.host+"…");
  const meter=el("meter");
  meter.hidden=false;
  meter.removeAttribute("value");
  frame.onload=()=>{
    if (pending?.port!==port) return;
    // Only the fresh opaque sandbox receives this one-time channel and public URL.
    frame.contentWindow.postMessage({...data,limit:LIMIT},"*",[port2]);
  };
  port.onmessage=({data:response})=>{
    if (pending?.port!==port || !el("online").open) return;
    clearTimeout(pending.timer);
    pending.timer=setTimeout(()=>fail("Upłynął czas oczekiwania na plik."),75000);
    if (response.error) return fail(response.error);
    if (response.blob) {
      const file=new File([response.blob],url.pathname.split("/").pop());
      finishTransfer();
      el("online").close();
      openFile(file,{host:url.hostname,sha256:response.digest,verified:!!data.sha256});
      return;
    }
    if (response.total) {meter.max=response.total;meter.value=response.bytes;}
    text("network",response.checking?"Sprawdzam SHA-256…":
      mib(response.bytes)+(response.total?" / "+mib(response.total):""));
  };
  document.body.append(frame);
};
document.querySelectorAll("#decisionPresets button").forEach(b => {
  b.onclick = () => {
    const preset = DECISION_PRESETS[b.dataset.preset];
    if (preset) { el("prompt").value = preset; preview(); }
  };
});
showDemo();controls();clearOutput();
const choice=models.find(m=>location.hash==="#model="+m.id);
if (choice) showSources(choice.id);
