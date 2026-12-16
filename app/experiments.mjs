// One local corpus per workspace. The UI previews exactly what goes into the prompt.
export const DOCUMENT_LIMIT = 65536;
const terms = value => value.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

export function fragments(value) {
  if (value.length > DOCUMENT_LIMIT) throw new Error("Dokument przekracza 65 536 znaków.");
  const parts = [];
  for (let line of value.split(/[\r\n]+/u)) {
    line = line.trim();
    while (line.length) {
      let n = 480;
      if (line.length > n) {
        const space = line.lastIndexOf(" ",n);
        if (space > 240) n = space;
        if (/[\uD800-\uDBFF]/.test(line[n-1])) n--;
      }
      parts.push(line.slice(0,n).trim());
      if (parts.length > 256) throw new Error("Użyj maksymalnie 256 fragmentów.");
      line = line.slice(n).trim();
    }
  }
  return parts;
}

// BM25, k1=1.2, b=0.75. Prefer earlier text on equal scores.
export function retrieve(value, question) {
  const keys = new Set(terms(question));
  const parts = fragments(value);
  if (!parts.length || !keys.size) return [];
  const df = new Map();
  let length = 0;
  const rows = parts.map((content, index) => {
    const words = terms(content);
    length += words.length;
    const counts = new Map();
    for (const word of words) {
      if (keys.has(word)) counts.set(word, (counts.get(word) || 0) + 1);
    }
    for (const word of counts.keys()) df.set(word, (df.get(word) || 0) + 1);
    return {content, number:index+1, counts, size:words.length};
  });
  const average = length / rows.length || 1;
  return rows.map(({content, number, counts, size}) => {
    let score = 0;
    for (const [word, count] of counts) {
      const idf = Math.log((rows.length+1)/(df.get(word)+0.5));
      score += idf*count*2.2/(count+1.2*(0.25+0.75*size/average));
    }
    return {content, number, score};
  }).filter(x=>x.score>0).sort((a,b)=>b.score-a.score || a.number-b.number);
}

export function prepare(question, document, enabled) {
  if (!enabled) return {input:question, source:null};
  const source = retrieve(document,question)[0];
  if (!source) throw new Error("Brak pasującego fragmentu. Zmień pytanie, źródło lub wyłącz RAG.");
  const input = "Source:\n"+source.content+"\n\nQuestion: "+question+"\nAnswer:";
  return {input, source};
}

import {parseScope, assertSecretFree} from "./scope.mjs";

export const LOCAL="scope://onitok.com/onitok/local";
export function context(uri) {
  const scope=parseScope(uri);
  if (scope.uri!==uri) throw new Error("Niekanoniczny zakres.");
  assertSecretFree(scope.segments);
  return {scope:uri,service_ref:"service://"+scope.path+"/lab"};
}

export function accepts(record,uri) {
  if (!record || typeof record!=="object") return false;
  if (!("scope" in record) && !("service_ref" in record)) return uri===LOCAL;
  return record.scope===uri && record.service_ref===context(uri).service_ref;
}

export function projectStore(factory,uri=LOCAL) {
  const binding=context(uri);
  // Keep the original database only for legacy, unscoped local projects.
  const name=uri===LOCAL?"onitok-lab":"onitok-lab:"+uri;
  const valid=value=>accepts(value,uri) && Array.isArray(value.runs) && value.runs.every(run=>accepts(run,uri));
  function transaction(mode, action) {
    return new Promise((resolve,reject)=>{
      if (!factory) return reject(new Error("IndexedDB unavailable"));
      const open = factory.open(name,1);
      open.onupgradeneeded = () => open.result.createObjectStore("projects",{keyPath:"id"});
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = db.transaction("projects",mode);
          const request = action(tx.objectStore("projects"));
          tx.oncomplete = () => resolve(request.result);
          tx.onabort = () => reject(tx.error);
        } catch (e) {reject(e);}
        finally {db.close();}
      };
    });
  }
  return {
    async add(value) {
      if (!valid(value)) throw new Error("Niezgodny zakres projektu.");
      return transaction("readwrite",store=>store.add({...value,...binding}));
    },
    list: async () => (await transaction("readonly",store=>store.getAll())).filter(valid),
    remove: id => transaction("readwrite",store=>{
      const read=store.get(id);
      read.onsuccess=()=>{if(valid(read.result)) store.delete(id);};
      return read;
    }),
  };
}

export function notes(a,b) {
  if (a.mode!==b.mode) return "Różne jednostki. Demo liczy znaki, a GGUF tokeny.";
  if (a.state==="stopped" || b.state==="stopped") return "Porównanie obejmuje przerwaną próbę.";
  if (a.prompt!==b.prompt) return "Próby zawierają różne pytania.";
  if (a.source?.content!==b.source?.content) return "Próby mają różny kontekst. RAG dodaje fragment i szablon pytania.";
  if (a.temperature!==b.temperature || a.limit!==b.limit) return "Różne ustawienia generacji.";
  return "Identyczne wejście, temperatura i limit. Czasy dotyczą pojedynczych prób.";
}
