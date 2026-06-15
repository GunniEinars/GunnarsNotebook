
const path = require('path');

function testPdfLoad() {
  console.log('Testing pdf-parse loading...');
  try {
    const lib = require('pdf-parse');
    console.log('Standard require success:', typeof lib);
    console.log('Keys:', Object.keys(lib));
    if (typeof lib.PDFParse === 'function') console.log('Found PDFParse function');
    if (typeof lib.default === 'function') console.log('Found default function');
    if (lib.default && typeof lib.default.PDFParse === 'function') console.log('Found default.PDFParse function');
  } catch (e) {
    console.log('Standard require failed');
    try {
      const explicitPath = path.join(process.cwd(), 'node_modules', 'pdf-parse', 'dist', 'pdf-parse', 'cjs', 'index.cjs');
      console.log('Trying explicit path:', explicitPath);
      const lib = require(explicitPath);
      console.log('Explicit path success:', typeof lib);
    } catch (e2) {
      console.log('Explicit path failed');
      try {
        const otherPath = path.join(process.cwd(), 'node_modules', 'pdf-parse', 'dist', 'node', 'cjs', 'index.cjs');
        console.log('Trying other path:', otherPath);
        const lib = require(otherPath);
        console.log('Other path success:', typeof lib);
      } catch (e3) {
        console.log('All paths failed');
      }
    }
  }
}

testPdfLoad();
