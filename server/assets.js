// Versioned asset URLs. index.html is served with /css/ and /js/ rewritten to
// /v/<version>/css/ and /v/<version>/js/; module imports are relative, so the
// whole module graph carries the version. Proxies and CDNs (Cloudflare forces
// a 4 h browser TTL on .js/.css) then cannot mix old and new files after an
// update.

// Split "/v/<id>/js/app.js" into { rel: "/js/app.js", version: "<id>" }.
export function splitVersion(pathname) {
  const m = /^\/v\/([A-Za-z0-9._-]{1,40})(\/.*)$/.exec(pathname);
  return m ? { rel: m[2], version: m[1] } : { rel: pathname, version: null };
}

// Point the page's stylesheet and module script at the versioned paths.
export function versionHtml(html, version) {
  return html.replace(/(\s(?:href|src)=")\/(css|js)\//g, `$1/v/${version}/$2/`);
}

// Only the current version may be cached for long: a request for an older
// version gets today's file, which must not be stored under the old URL.
export function cacheControl(ext, version, current) {
  if (version && version === current) return 'public, max-age=31536000, immutable';
  if (ext === '.png') return 'public, max-age=86400';
  return 'no-cache';
}
