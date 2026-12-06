#!/usr/bin/env node
/**
 * Build a webOS IPK package from the dist/ folder.
 * An IPK is an AR archive containing:
 *   - debian-binary  (text "2.0\n")
 *   - control.tar.gz (package metadata)
 *   - data.tar.gz    (app files)
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const os = require('os');

const ROOT = __dirname;
const DIST = path.join(ROOT, 'dist');
const appInfo = JSON.parse(fs.readFileSync(path.join(DIST, 'appinfo.json'), 'utf8'));
const PKG_ID = appInfo.id;
const VERSION = appInfo.version;
const IPK_NAME = `${PKG_ID}_${VERSION}_all.ipk`;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipk-'));
const dataDir = path.join(tmpDir, 'data', 'usr', 'palm', 'applications', PKG_ID);
const controlDir = path.join(tmpDir, 'control');

// Create directory structure
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(controlDir, { recursive: true });

// Copy dist/ contents into data dir
function copyRecursive(src, dest) {
  const entries = fs.readdirSync(src, { withFileTypes: true });
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}
copyRecursive(DIST, dataDir);

// Create control file
const controlContent = [
  `Package: ${PKG_ID}`,
  `Version: ${VERSION}`,
  `Section: misc`,
  `Priority: optional`,
  `Architecture: all`,
  `maintainer: ${appInfo.vendor || 'webOS Dev'}`,
  `Description: ${appInfo.title || PKG_ID}`,
  `webOS-Package-Format-Version: 2`,
  `webOS-Packager-Version: x.x.x`,
  ''
].join('\n');
fs.writeFileSync(path.join(controlDir, 'control'), controlContent);

// Create debian-binary
const debBinary = path.join(tmpDir, 'debian-binary');
fs.writeFileSync(debBinary, '2.0\n');

// Create tar.gz archives using system tar
const dataTar = path.join(tmpDir, 'data.tar.gz');
const controlTar = path.join(tmpDir, 'control.tar.gz');

// Use RELATIVE output paths with cwd set to tmpDir: Windows bsdtar interprets
// a "C:" prefix in file arguments as a remote-host spec and fails otherwise.
execSync('tar czf data.tar.gz -C "data" .', { cwd: tmpDir });
execSync('tar czf control.tar.gz -C "control" .', { cwd: tmpDir });

// Build AR archive manually
function arHeader(name, size) {
  // AR header: 60 bytes
  // name[16] mtime[12] uid[6] gid[6] mode[8] size[10] magic[2]
  const mtime = Math.floor(Date.now() / 1000).toString();
  let hdr = '';
  hdr += (name + '/').padEnd(16);        // name (with trailing /)
  hdr += mtime.padEnd(12);              // modification time
  hdr += '0'.padEnd(6);                 // owner id
  hdr += '0'.padEnd(6);                 // group id
  hdr += '100644'.padEnd(8);            // file mode
  hdr += size.toString().padEnd(10);    // file size
  hdr += '`\n';                         // header magic
  return Buffer.from(hdr, 'ascii');
}

const arMagic = Buffer.from('!<arch>\n', 'ascii');
const debBinaryData = fs.readFileSync(debBinary);
const controlTarData = fs.readFileSync(controlTar);
const dataTarData = fs.readFileSync(dataTar);

const parts = [
  arMagic,
  arHeader('debian-binary', debBinaryData.length),
  debBinaryData,
  ...(debBinaryData.length % 2 !== 0 ? [Buffer.from('\n')] : []),
  arHeader('control.tar.gz', controlTarData.length),
  controlTarData,
  ...(controlTarData.length % 2 !== 0 ? [Buffer.from('\n')] : []),
  arHeader('data.tar.gz', dataTarData.length),
  dataTarData,
  ...(dataTarData.length % 2 !== 0 ? [Buffer.from('\n')] : []),
];

const ipkBuffer = Buffer.concat(parts);
const outputPath = path.join(ROOT, IPK_NAME);
fs.writeFileSync(outputPath, ipkBuffer);

// Cleanup
fs.rmSync(tmpDir, { recursive: true, force: true });

console.log(`\n✓ Created ${IPK_NAME} (${(ipkBuffer.length / 1024).toFixed(1)} KB)`);
