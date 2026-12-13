require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { getDb } = require('./db');
const { authenticateMerchant } = require('./middleware/auth');
const { callbackConfigured } = require('./services/paymentCallback');
const { networkUrls, setupLink } = require('./services/serverInfo');
const { version } = require('../package.json');

const startedAt = Date.now();

function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '100kb' }));

  app.get('/', (req, res) => res.json({
    success: true, service: 'payment-api', version, mode: 'SIMULATION',
    endpoints: ['/health', '/api/ping', '/api/transactions'],
  }));
  app.get('/health', (req, res) => res.json({
    status: 'OK', service: 'payment-api', version, mode: 'SIMULATION',
    uptime_seconds: Math.round((Date.now() - startedAt) / 1000), server_time: new Date().toISOString(),
  }));
  // Dipakai Smart Pay untuk "Tes Koneksi": memastikan URL benar, API key cocok,
  // dan kunci tanda tangan webhook sudah diisi (dibutuhkan endpoint status/bayar).
  app.get('/api/ping', authenticateMerchant, (req, res) => res.json({
    success: true,
    data: {
      service: 'payment-api', version, mode: 'SIMULATION',
      merchant: { id: req.merchant.id, name: req.merchant.name },
      callback_signing: callbackConfigured(req.merchant),
      callback_url_set: !!req.merchant.callback_url,
      server_time: new Date().toISOString(),
    },
  }));
  app.use('/api/transactions', require('./routes/transactions'));

  // Semua jawaban tetap JSON { success, error } agar klien bisa menampilkan pesan yang jelas.
  app.use((req, res) => res.status(404).json({ success: false, error: `Endpoint ${req.method} ${req.path} tidak ditemukan` }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ success: false, error: 'Body JSON tidak valid' });
    if (err?.type === 'entity.too.large') return res.status(413).json({ success: false, error: 'Body terlalu besar' });
    console.error('Unhandled error', { message: err?.message });
    return res.status(500).json({ success: false, error: 'Internal server error' });
  });
  return app;
}

async function startServer() {
  await getDb();
  const port = Number(process.env.PORT) || 3000;
  const server = createApp().listen(port, '0.0.0.0');
  server.once('listening', () => printStartupInfo(port));
  return server;
}

function printStartupInfo(port) {
  const onRailway = !!process.env.RAILWAY_ENVIRONMENT;
  console.log(`Payment API v${version} berjalan di port ${port} (mode SIMULATION)`);
  if (onRailway) return;
  const urls = networkUrls(port);
  console.log('Alamat untuk Smart Pay:');
  console.log(`  - Emulator Android : http://10.0.2.2:${port}`);
  console.log(`  - HP via USB (adb reverse tcp:${port} tcp:${port}) : http://127.0.0.1:${port}`);
  for (const url of urls) console.log(`  - HP satu WiFi     : ${url}`);
  if (process.env.SETUP_QR === '0' || !urls.length || !process.env.API_KEY) return;
  const link = setupLink({ name: 'Laptop (LAN)', url: urls[0], apiKey: process.env.API_KEY });
  console.log('\nScan QR ini dari Smart Pay (Saya > Server & Koneksi > Impor dari QR) untuk mengisi URL + API key otomatis.');
  console.log('Matikan dengan SETUP_QR=0. Jangan bagikan QR ini: berisi API key.\n');
  try { require('qrcode-terminal').generate(link, { small: true }); } catch { console.log(link); }
}

if (require.main === module) startServer().catch(() => { console.error('Payment API startup failed; verify private configuration.'); process.exitCode = 1; });
module.exports = { createApp, startServer };
