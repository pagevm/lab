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
function card(type,title,tag,description,keywords) {
  const article=el("article","");
  const body=el("div","","body");
  const actions=el("div","","actions");
  body.append(el("small",tag),el("h3",title),el("p",description));
  article.append(body,actions);
  document.querySelector("#"+type+" .cards").append(article);
  entries.push({type,article,text:[title,tag,description,keywords].join(" ").toLowerCase()});
  return {body,actions};
}
const descriptions={
  smol135:"Najmniejszy plik w katalogu. Zacznij od generowania krótkiego tekstu.",
  smol360:"Porównaj z wersją 135M na tym samym pytaniu i fragmencie dokumentu.",
  qwen05:"Sprawdź polecenia po polsku. Wybierz jedno z dwóch źródeł tego samego pliku."
};
const unique=models.filter((model,i)=>models.findIndex(other=>other.sha256===model.sha256)===i);
for (const model of unique.sort((a,b)=>a.size-b.size)) {
  const sources=models.filter(m=>m.sha256===model.sha256);
  const {body,actions}=card("model",model.name,"GGUF  /  Q4_K_M    ·    "+(model.size/1048576).toFixed(1).replace(".",",")+" MiB",
    descriptions[model.id],sources.map(m=>m.provider+" "+m.url).join(" "));
  const label=el("label","Źródło");
  const select=el("select","");
  select.add(new Option(sources[0].provider,sources[0].id));
  for (const m of sources.slice(1)) select.add(new Option(m.provider,m.id));
  const page=link("Karta modelu ↗",model.page);
  label.append(sources.length>1 ? select : el("span",model.provider));
  const details=el("details","");
  details.append(el("summary","SHA-256 · Apache 2.0"),el("code",model.sha256));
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
  for (const {type,article,text} of entries) {
    article.hidden=(current!=="all" && current!==type) || !words.every(w=>text.includes(w));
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
