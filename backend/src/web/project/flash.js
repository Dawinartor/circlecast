// Flashes a new ESP32-C3 over USB from the project page (Web Serial, Chrome and Edge on a computer).
// Writes the full image of the release (bootloader, partition table, app; firmware/tools/release.py)
// to 0x0. That also clears the settings of the pager. esptool.js: Espressif, Apache 2.0.
import { ESPLoader, Transport } from '/api/projekt/esptool.js';

const failed = (userText) => Object.assign(new Error(userText), { userText });

async function download(url, sha256) {
  const res = await fetch(url);
  if (!res.ok) throw failed('Die Firmware ließ sich nicht laden. Lade die Seite neu und versuch es noch einmal.');
  const data = await res.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  if ([...hash].map((b) => b.toString(16).padStart(2, '0')).join('') !== sha256) {
    throw failed('Die Firmware kam nicht vollständig an. Lade die Seite neu und versuch es noch einmal.');
  }
  return new Uint8Array(data);
}

export async function flash({ port, url, sha256, onStep, onProgress }) {
  onStep('Firmware wird geladen …');
  const data = await download(url, sha256);
  const transport = new Transport(port, false);
  try {
    onStep('Verbindung zum Pager …');
    const quiet = { clean() {}, write() {}, writeLine() {} };
    // The same speed throughout: over the chip's own USB it makes no difference, and the port stays open
    const loader = new ESPLoader({ transport, baudrate: 115200, romBaudrate: 115200, terminal: quiet });
    await loader.main();
    if (loader.chip.CHIP_NAME !== 'ESP32-C3') throw failed(`Das ist ein ${loader.chip.CHIP_NAME}. Die Firmware ist nur für den ESP32-C3.`);
    onStep('Firmware wird geschrieben. Kabel stecken lassen …');
    await loader.writeFlash({
      fileArray: [{ data, address: 0 }],
      flashMode: 'keep', flashFreq: 'keep', flashSize: 'keep',
      eraseAll: false, compress: true,
      reportProgress: (_, written, total) => onProgress((100 * written) / total),
    });
    await loader.after('hard_reset');
  } finally {
    await transport.disconnect().catch(() => {});
  }
}
