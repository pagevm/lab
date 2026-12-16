import {Wllama} from "./engine.js";
import {binary} from "./runtime.js";
import {inspect, sample, simulate} from "./gguf.js";

const el = id => document.getElementById(id);
const text = (id, value) => { el(id).textContent = value; };
const format = (n, digits=2) => n.toFixed(digits).replace(".", ",");
const wait = ms => new Promise(resolve=>setTimeout(resolve, ms));
const plots = ["matrix", "timing"].map(id=>el(id).getContext("2d"));
const runs = [];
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
  for (const id of ["open","run","prompt","limit","temp"]) el(id).disabled = busy || loading;
  el("stop").disabled = !busy;
  el("reset").disabled = busy || loading;
  el("save").disabled = !last || busy;
  el("copy").disabled = !last?.answer || busy;
}
function download(run) {
  const blob = new Blob([JSON.stringify(run,null,2)], {type:"application/json"});
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "onitok-" + run.started.replace(/[:.]/g,"-") + ".json";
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
function showDemo() {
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
function paint() {
  if (!weights) return;
  const {rounded,peak,error:rmse}=simulate(weights,Number(el("bits").value));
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
el("matrix").onpointerleave=paint;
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
async function openFile(input) {
  if (!input || busy || loading) return;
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
    if (old) await old.exit();
    text("load","Ładuję do WebAssembly…");
    const bytes=Uint8Array.from(atob(binary),c=>c.charCodeAt(0));
    const url=URL.createObjectURL(new Blob([bytes],{type:"application/wasm"}));
    try {
      next=new Wllama({"single-thread/wllama.wasm":url},
        {suppressNativeLog:true,logger:{log:noop,debug:noop,warn:noop,error:noop}});
      await next.loadModel([input],{n_ctx:512,n_batch:64,n_threads:1,seed:42});
    } finally {URL.revokeObjectURL(url);}
    engine=next; file=input; model=parsed;
    text("model",model.name==="GGUF" ? file.name : model.name);
    text("meta",[model.architecture,format(file.size/1048576,1)+" MiB",model.tensors.length+" tensorów","GGUF v3"].filter(Boolean).join(" · "));
    text("load","● Załadowano lokalnie");text("device","WASM · CPU");
    text("mode","GGUF · kontekst 512");text("units","tokenów");text("rate","tokenów/s");
    text("limitLabel","Limit tokenów");
    if (el("prompt").value==="Model językowy") el("prompt").value="The capital of France is";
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
  const temperature=Number(el("temp").value),limit=Number(el("limit").value);
  busy=true;signal=new AbortController();
  clearOutput();controls();error();status("Wejście",0);
  text("prefix",prompt);text("completion","");
  el("completion").classList.add("live");
  el("cursor").hidden=false;
  const run={started:new Date().toISOString(),model:el("model").textContent,mode:file?"GGUF":"demo",
    prompt,temperature,limit,unit:file?"token":"character",answer:"",intervalMs:[]};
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
    if (engine) {
      const tokens=await engine.tokenize(prompt,true);
      if (tokens.length+limit+1>512) throw new RangeError();
      if (!signal.signal.aborted) {
        status("Generowanie",1);
        await engine.createCompletion(prompt,{nPredict:limit,sampling:{temp:temperature},useCache:false,
          abortSignal:signal.signal,onNewToken:(_,__,value)=>{if(!signal.signal.aborted) tick(value);}});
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
        "Nie udało się dokończyć generacji. Spróbuj krótszego tekstu lub innego modelu.");
      status("Błąd");
      return;
    }
  } finally {
    clearInterval(clock);
    run.durationMs=Math.round(performance.now()-start);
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
    head.textContent=item.model+" · T "+format(item.temperature,1)+" · "+item.intervalMs.length+"/"+item.limit+" · "+(item.state==="done"?"zakończono":"zatrzymano");
    body.textContent=item.prompt+item.answer;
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
document.querySelectorAll("dialog button").forEach(b=>b.onclick=()=>b.closest("dialog").close());
el("reset").onclick=async()=>{
  if (busy || loading) return;
  loading=true;
  const old=engine;
  engine=file=null;
  runs.length=0;
  el("list").replaceChildren();
  text("count",0);
  el("prompt").value="Model językowy";
  el("limit").value="32";
  el("bits").value="0";
  el("temp").value="0.7";
  el("temp").oninput();
  clearOutput(); error(); showDemo(); controls();
  if (old) await old.exit().catch(noop);
  loading=false;
  controls();status("Gotowy");
};
el("copy").onclick=async()=>{
  try {await navigator.clipboard.writeText(last.answer);text("copy","Skopiowano");}
  catch {error("Zaznacz tekst wyniku i skopiuj go ręcznie.");}
  setTimeout(()=>text("copy","Kopiuj"),1800);
};
showDemo();controls();clearOutput();
