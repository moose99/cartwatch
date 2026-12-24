// Shared by the browser tests: where the extension is, where to put screenshots, and a
// throwaway certificate for the mock Amazon servers.
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');

const EXT = process.env.CARTWATCH_DIR || path.resolve(__dirname, '../..');
const OUT = path.join(os.tmpdir(), 'cartwatch-e2e');
fs.mkdirSync(OUT, { recursive: true });

function tls() {
  const key = path.join(OUT, 'key.pem'),
    cert = path.join(OUT, 'cert.pem');
  if (!fs.existsSync(cert)) {
    execFileSync(
      'openssl',
      ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '3650', '-subj', '/CN=localhost'],
      { stdio: 'ignore' },
    );
  }
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
}

module.exports = { chromium, EXT, OUT, tls };
