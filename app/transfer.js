// Runs in an opaque sandbox. Only the parent can attach the single-use port.
"use strict";
class Rejected extends Error {}
async function transfer({url, size, sha256, limit}, port) {
  const controller = new AbortController();
  port.postMessage({bytes:0,total:size});
  const post = data => port.postMessage(data);
  const timeout = () => controller.abort();
  let timer = setTimeout(timeout,60000);
  try {
    const response = await fetch(url,{
      credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store",
      mode:"cors",signal:controller.signal
    });
    if (response.status !== 200 || !response.body) throw new Rejected("Serwer zwrócił HTTP "+response.status+". Wybierz bezpośredni adres publicznego pliku.");
    const declared = Number(response.headers.get("content-length")) || 0;
    const total = size || declared;
    const tooBig = "Plik przekracza limit 768 MiB.";
    if (declared > limit) throw new Rejected(tooBig);
    const reader = response.body.getReader(), chunks=[];
    const magic=[71,71,85,70,3,0,0,0];
    let bytes=0, last=-Infinity;
    while (true) {
      clearTimeout(timer);
      timer=setTimeout(timeout,60000);
      const {value,done}=await reader.read();
      if (done) break;
      if (bytes+value.length>limit) throw new Rejected(tooBig);
      if (size && bytes+value.length>size) throw new Rejected("Plik jest większy niż wskazuje katalog.");
      for (let i=0;i<value.length && bytes+i<magic.length;i++) {
        if (value[i]!==magic[bytes+i]) throw new Rejected("To nie jest plik GGUF v3. Sprawdź, czy link prowadzi do pliku zamiast strony WWW.");
      }
      bytes+=value.length;
      chunks.push(value);
      if (performance.now()-last>125) {
        post({bytes,total});
        last=performance.now();
      }
    }
    clearTimeout(timer);
    if (bytes<24 || (size && bytes!==size)) throw new Rejected("Niepełny plik GGUF.");
    post({bytes,total:bytes,checking:true});
    const blob = new Blob(chunks);
    chunks.length=0;
    const hash=await crypto.subtle.digest("SHA-256",await blob.arrayBuffer());
    const digest=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("");
    if (sha256 && digest!==sha256) throw new Rejected("Niezgodny SHA-256. Plik został odrzucony.");
    post({blob,digest});
  } catch(e) {
    post({error:e instanceof Rejected ? e.message : controller.signal.aborted ?
      "Serwer nie przesłał danych przez 60 sekund." :
      "Nie można pobrać pliku. Sprawdź sieć i CORS. Możesz pobrać go na dysk i użyć „Otwórz GGUF”."});
  } finally {clearTimeout(timer);controller.abort();port.close();}
}
function receive(event) {
  if (event.source!==parent || parent===window || !event.ports[0]) return;
  window.removeEventListener("message",receive);
  transfer(event.data,event.ports[0]);
}
window.addEventListener("message",receive);
