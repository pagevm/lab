import {models} from "./models.js";
const el=(tag,value,cls)=>{
  const node=document.createElement(tag);
  node.textContent=value;
  if (cls) node.className=cls;
  return node;
};
function link(title,url,cls) {
  const a=el("a",title,cls);
  a.href=url;
  a.rel="noreferrer";
  return a;
}
const entries=[];
function card(type,title,tag,description,keywords,isDecision=false) {
  const article=el("article","");
  const body=el("div","","body");
  const actions=el("div","","actions");
  body.append(el("small",tag),el("h3",title),el("p",description));
  article.append(body,actions);
  document.querySelector("#"+type+" .cards").append(article);
  entries.push({type,isDecision,article,text:[title,tag,description,keywords].join(" ").toLowerCase()});
  return {body,actions};
}
const descriptions={
  smol135:"Najmniejszy plik w katalogu. Zacznij od generowania krótkiego tekstu.",
  "granite4-h-350m":"Hybrydowa architektura IBM Mamba-2 + Transformer. Szybki tool-calling, routing i niski narzut pamięci.",
  "lfm2-350m-extract":"Ekstrakcja danych i pól JSON z tekstu na podstawie schematu.",
  "lfm2-350m-math":"Model LiquidAI zoptymalizowany pod obliczenia matematyczne, logikę i sprawdzanie kroków.",
  "lfm25-350m":"Nowa generacja LiquidAI LFM2.5 do szybkich zadań lokalnych i streszczeń.",
  "granite4-350m":"Kompaktowy model IBM do decyzji, tool-callingu i odpowiedzi z kontekstem RAG.",
  "gemma3-270m":"Ultralekki model instrukcyjny Google Gemma 3 (270M) do krótkich poleceń.",
  smol360:"Porównaj z wersją 135M na tym samym pytaniu i fragmencie dokumentu.",
  "functiongemma-270m":"Model Google wyspecjalizowany w wywołaniach funkcji, routingu i wyborze akcji JSON.",
  "qwen3-06b":"Model z trybem rozumowania (<think>), logiką i obsługą instrukcji.",
  "d1-omni-600m":"Przeglądarkowy model decyzyjny z rodziny d1 (odpowiednik d1:2b w Q8_0). Klasyfikacja, routing i oceny System One po polsku.",
  "lfm2-700m":"Większy model wielojęzyczny z dobrą jakością krótkich odpowiedzi po polsku.",
  "qwen3guard-06b":"Klasyfikator bezpieczeństwa (Safe / Controversial / Unsafe) w 119 językach, w tym po polsku.",
  qwen05:"Sprawdź polecenia po polsku. Wybierz jedno z dwóch źródeł tego samego pliku.",
  "qwen25-coder-05b":"Specjalista od kodu, skryptów, wyrażeń regularnych i zapytań SQL."
};
const unique=models.filter((model,i)=>models.findIndex(other=>other.sha256===model.sha256)===i);
for (const model of unique.sort((a,b)=>a.size-b.size)) {
  const sources=models.filter(m=>m.sha256===model.sha256);
  const quant=model.quant || "Q4_K_M";
  const category=model.category || "Ogólny";
  const license=model.license || "Apache 2.0";
  const extra=[category,quant,license,
    model.decision?"decyzyjny d1 systemone klasyfikacja routing":"",
    model.routing?"decyzyjny tool routing json reasoning":""].filter(Boolean).join(" ");
  const {body,actions}=card("model",model.name,
    "GGUF  /  "+quant+"  ·  "+(model.size/1048576).toFixed(1).replace(".",",")+" MiB  ·  "+category,
    descriptions[model.id] || "",sources.map(m=>m.provider+" "+m.page).join(" ")+" "+extra,
    Boolean(model.routing || model.decision));
  const label=el("label","Źródło");
  const select=el("select","");
  select.add(new Option(sources[0].provider,sources[0].id));
  for (const m of sources.slice(1)) select.add(new Option(m.provider,m.id));
  const page=link("Karta modelu ↗",model.page);
  label.append(sources.length>1 ? select : el("span",model.provider));
  const details=el("details","");
  details.append(el("summary","SHA-256 · "+license),el("code",model.sha256));
  body.append(label,details,page);
  const open=link("Otwórz w Lab ↗","#","primary"),download=link("Pobierz ↓","#","secondary");
  function update() {
    const m=sources[select.selectedIndex];
    open.href="https://lab.pagevm.com/#model="+m.id;
    download.href=m.url;
    page.href=m.page;
  }
  select.onchange=update;update();
  actions.append(open,download);
}
const resources=[
  ["app","Ollama","Desktop / CLI","Uruchom model na komputerze i udostępnij go lokalnym aplikacjom przez API.","https://ollama.com/download"],
  ["app","LM Studio","Desktop","Znajdź model i prowadź rozmowę w aplikacji z interfejsem graficznym.","https://lmstudio.ai/download"],
  ["app","Jan","Desktop","Wybierz instalator z wydań projektu i zacznij czat z lokalnym modelem.","https://github.com/janhq/jan/releases"],
  ["tool","llama.cpp","CLI / serwer","Pobierz gotowe pliki wykonywalne do uruchamiania GGUF i testowania wydajności.","https://github.com/ggml-org/llama.cpp/releases"],
  ["tool","Hugging Face CLI","CLI / hf","Pobieraj konkretne pliki i wersje repozytoriów za pomocą polecenia hf download.","https://huggingface.co/docs/huggingface_hub/guides/cli"],
  ["tool","Konwersja do GGUF","Python / llama.cpp","Znajdź skrypt convert_hf_to_gguf.py i instrukcje przygotowania własnych wag.","https://github.com/ggml-org/llama.cpp"]
];
for (const [type,title,tag,description,url] of resources) {
  const {actions}=card(type,title,tag,description,url);
  actions.append(link(type==="app"?"Pobieranie ↗":"Strona projektu ↗",url,"secondary"));
}
const search=document.querySelector("#search");
let current="all";
function filter() {
  const words=search.value.toLowerCase().trim().split(/\s+/);
  const shown=new Set();
  for (const {type,isDecision,article,text} of entries) {
    const matchType=current==="all" || current===type || (current==="decision" && isDecision);
    article.hidden=!matchType || !words.every(w=>text.includes(w));
    if (!article.hidden) shown.add(type);
  }
  document.querySelectorAll("section").forEach(s=>s.hidden=!shown.has(s.id));
  document.querySelector("#empty").hidden=shown.size>0;
}
search.oninput=filter;
const buttons=document.querySelectorAll("[data-filter]");
for (const button of buttons) button.onclick=()=>{
  current=button.dataset.filter;
  buttons.forEach(b=>b.setAttribute("aria-pressed",b===button));
  filter();
};
