// The location fragment is only a catalog key. It never contains an arbitrary URL.
export function validateAddress(raw) {
  let url;
  try {url=new URL(raw.trim());} catch {throw new Error("Wklej bezpośredni adres HTTPS pliku GGUF.");}
  if (url.hostname==="huggingface.co" && url.search==="?download=true") url.search="";
  if (url.protocol!=="https:" || url.username || url.password || url.port || url.search || url.hash) {
    throw new Error("Użyj publicznego adresu HTTPS bez loginu, portu, parametrów i fragmentu.");
  }
  const host=url.hostname.replace(/\.$/,"");
  if (!host.includes(".") || /(^|\.)(localhost|local|internal|pagevm\.com|onitok\.com)$|^\d+(\.\d+){3}$|[\[\]]/i.test(host)) {
    throw new Error("Podaj zewnętrzną domenę dostawcy.");
  }
  if (host==="huggingface.co" || host==="modelscope.cn" || host==="www.modelscope.cn") {
    url.pathname=url.pathname.replace("/blob/","/resolve/");
  }
  if (!/\/[^/]+\.gguf$/i.test(url.pathname)) throw new Error("Adres powinien kończyć się nazwą pliku .gguf.");
  return url;
}

export function selection(raw, checksum, models) {
  const url=validateAddress(raw);
  const known=models.find(m=>m.url===url.href);
  const value=checksum.trim().toLowerCase();
  if (value && !/^[0-9a-f]{64}$/.test(value)) throw new Error("SHA-256 musi zawierać 64 cyfry szesnastkowe.");
  if (known && value && value!==known.sha256) throw new Error("Podany SHA-256 różni się od katalogowego.");
  return {url:url.href,sha256:known?.sha256 || value,size:known?.size || 0};
}
