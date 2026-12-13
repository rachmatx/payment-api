const os = require('node:os');

/** Alamat IPv4 LAN mesin ini, untuk diisi di Smart Pay saat uji coba lokal. */
function networkUrls(port, interfaces = os.networkInterfaces()) {
  const urls = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    if (/^(docker|br-|veth|vmnet|vboxnet|virbr|lo)/i.test(name)) continue;
    for (const entry of entries || []) {
      const v4 = entry.family === 'IPv4' || entry.family === 4;
      if (v4 && !entry.internal) urls.push(`http://${entry.address}:${port}`);
    }
  }
  return urls;
}

/** Link konfigurasi yang dipahami Smart Pay: smartpay://config?name=&url=&key= */
function setupLink({ name, url, apiKey }) {
  const params = new URLSearchParams({ name, url, key: apiKey });
  return `smartpay://config?${params.toString()}`;
}

module.exports = { networkUrls, setupLink };
