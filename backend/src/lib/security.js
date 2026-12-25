// Security headers for the HTML pages (send page and admin page).
// The Content-Security-Policy only allows the page's own inline script (by its SHA-256 hash)
// and files from /api/assets. If an injected <script> or event handler ever got into a page,
// the browser would refuse to run it. This mainly protects the function key the admin page
// keeps in localStorage.
const crypto = require('node:crypto');

// Hashes of all inline <script> blocks, computed once from the final HTML
function inlineScriptHashes(html) {
  const hashes = [];
  for (const [, code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    hashes.push(`'sha256-${crypto.createHash('sha256').update(code, 'utf8').digest('base64')}'`);
  }
  return hashes;
}

// blobImages: the page shows pictures it made itself or the user picked (Patch 93)
function htmlHeaders(html, { blobImages = false } = {}) {
  const csp = [
    "default-src 'none'",
    `script-src 'self' ${inlineScriptHashes(html).join(' ')}`,
    "style-src 'self' 'unsafe-inline'",   // inline <style> blocks and style attributes
    "font-src 'self'",
    `img-src 'self'${blobImages ? ' blob:' : ''}`,
    "connect-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",            // no embedding in other sites (clickjacking)
  ].join('; ');
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': csp,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  };
}

module.exports = { htmlHeaders, inlineScriptHashes };
