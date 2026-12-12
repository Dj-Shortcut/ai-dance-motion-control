// Public website for RIG at https://rig.leaderbot.live.
// It has no bindings, secrets, database or storage. The landing page is static;
// the legal and company pages are read from the existing RIG website, so there
// is one source for terms, privacy, help and seller details. Account actions and
// the app itself stay on the existing RIG origin.
import {PACKAGES} from './website-packages.mjs';
import {FIXED_PRODUCTS, PHOTO_STANDARD} from './fixed-products.mjs';

const euro = new Intl.NumberFormat('nl-BE', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const packageRows = PACKAGES.map(({credits, amountCents}) =>
  `<tr><td>${credits / FIXED_PRODUCTS[PHOTO_STANDARD].priceCents} video's</td><td>€ ${euro.format(amountCents / 100)}</td></tr>`
).join('');

export const APP_ORIGIN = 'https://rig-motion-studio.shortcutcomputerguy.chatgpt.site';
export const PUBLIC_ORIGIN = 'https://rig.leaderbot.live';
const LEGAL = new Set(['/voorwaarden', '/privacy', '/hulp', '/bedrijfsgegevens']);
const APP_PATHS = [/^\/account\/verwijderen$/, /^\/help\/[a-z]+$/, /^\/app$/];

const headers = (type, extra = {}) => ({
  'content-type': type,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'strict-transport-security': 'max-age=31536000',
  ...extra,
});

const style = `body{background:#111719;color:#e5ede9;font:16px/1.65 system-ui,sans-serif;margin:0;padding:24px}
main{max-width:780px;margin:auto}a{color:#9de5bd}nav{display:flex;flex-wrap:wrap;gap:18px;margin-bottom:24px}
h1{font-size:36px;line-height:1.2;margin:24px 0 8px}h2{font-size:22px;margin-top:34px}
.lead{font-size:19px;color:#c9d8d1}.cta{display:inline-block;margin:18px 0;padding:12px 20px;border-radius:10px;background:#9de5bd;color:#0d1513;font-weight:600;text-decoration:none}
table{border-collapse:collapse;width:100%;margin:10px 0}td,th{border-bottom:1px solid #2c3a35;padding:8px 6px;text-align:left}
.note{color:#9bacaa;font-size:14px}footer{margin-top:44px;border-top:1px solid #2c3a35;padding-top:18px;font-size:14px;color:#9bacaa}`;

const nav = `<nav aria-label="RIG"><a href="/">RIG</a><a href="/voorwaarden">Voorwaarden</a><a href="/privacy">Privacy</a><a href="/hulp">Hulp en terugbetaling</a><a href="/bedrijfsgegevens">Bedrijfsgegevens</a></nav>`;

export function landingPage() {
  return `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>RIG — Zet je foto in beweging</title><meta name="description" content="Laat de persoon op je foto een beweging nadoen of iemand in een video vervangen.">
<link rel="canonical" href="${PUBLIC_ORIGIN}/"><style>${style}</style></head><body><main>${nav}
<h1>Zet je foto in beweging.</h1>
<p class="lead">Eén foto + één video = jouw nieuwe video.</p>
<p><strong>Op je foto</strong> doet de persoon op je foto de beweging uit de video na. De achtergrond van je foto blijft.</p>
<p><strong>In de video</strong> neemt de persoon op je foto de plaats in van iemand in de video.</p>
<a class="cta" href="${APP_ORIGIN}/">RIG openen</a>

<h2>Hoe het werkt</h2>
<ol><li>Kies een foto van een persoon en een video met de beweging.</li>
<li>Kies Op je foto of In de video en selecteer een fragment. Bij Op je foto kies je ook Standaard of Pro.</li>
<li>Je ziet hoeveel video’s het kost. Pas na jouw bevestiging maakt RIG de video.</li>
<li>De video komt in je RIG-account. Je kunt hem bekijken en bewaren.</li></ol>
<p class="note">Upload alleen beelden die je mag gebruiken, met toestemming van de mensen die erop staan.</p>

<h2>Prijzen</h2>
<p>Op je foto met <strong>Standaard</strong> kost 1 video. Op je foto met <strong>Pro</strong> en <strong>In de video</strong> kosten elk 2 video's.</p>
<p>Je koopt tegoed in pakketten en betaalt via Mollie. Met 2 video's kun je bijvoorbeeld twee keer Standaard kiezen of één keer Pro.</p>
<table><thead><tr><th>Tegoed</th><th>Pakketprijs</th></tr></thead><tbody>${packageRows}</tbody></table>
<p class="note">De prijzen zijn totale consumentenprijzen voor particulieren in België en Nederland. RIG valt onder de bijzondere vrijstellingsregeling van belasting; er wordt geen btw aangerekend.</p>

<h2>Terugbetaling en herroepen</h2>
<p>Lees de <a href="/voorwaarden">verkoopvoorwaarden</a> en <a href="/hulp">hulp en herroepen</a>. Een verzoek dien je in via je account of rechtstreeks per e-mail of telefoon.</p>

<h2>Contact</h2>
<p>Andy Arys · Savooistraat 50, 9400 Ninove, België<br>
<a href="mailto:info@andyarijs.dev">info@andyarijs.dev</a> · <a href="tel:+32486250705">+32 486 25 07 05</a><br>
Ondernemingsnummer 1040.495.145 · btw BE1040.495.145 · <a href="/bedrijfsgegevens">meer bedrijfsgegevens</a></p>

<footer>RIG is een dienst van Andy Arys, Belgische eenmanszaak. ${nav.replace('aria-label="RIG"', 'aria-label="Juridisch"')}</footer>
</main></body></html>`;
}

function notFound() {
  return new Response(`<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Niet gevonden · RIG</title><style>${style}</style></head><body><main>${nav}<h1>Niet gevonden</h1><p>Deze pagina bestaat niet. <a href="/">Naar de startpagina</a>.</p></main></body></html>`,
    {status: 404, headers: headers('text/html; charset=utf-8', {'cache-control': 'public, max-age=300'})});
}

async function legal(path, fetcher, lang) {
  let upstream;
  try { upstream = await fetcher(APP_ORIGIN + path + (lang ? '?lang=' + lang : ''), {headers: {accept: 'text/html'}, redirect: 'manual', cf: {cacheTtl: 300}}); }
  catch { upstream = null; }
  if (!upstream || upstream.status !== 200 || !(upstream.headers.get('content-type') || '').startsWith('text/html')) {
    return new Response('De pagina is tijdelijk niet beschikbaar. Probeer het straks opnieuw of mail info@andyarijs.dev.',
      {status: 503, headers: headers('text/plain; charset=utf-8', {'cache-control': 'no-store', 'retry-after': '60'})});
  }
  // The upstream "RIG openen" link points to "/", which here is the public start page.
  const body = (await upstream.text()).replace('<head>', `<head><link rel="canonical" href="${PUBLIC_ORIGIN}${path}">`);
  return new Response(body, {status: 200, headers: headers('text/html; charset=utf-8', {'cache-control': 'public, max-age=300'})});
}

export async function handlePublicSite(request, fetcher = fetch) {
  const url = new URL(request.url);
  if (url.protocol === 'http:') { url.protocol = 'https:'; return Response.redirect(url.toString(), 301); }
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, {status: 405, headers: {allow: 'GET, HEAD'}});
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : '/';
  let response;
  if (path === '/' || path === '/index.html') response = new Response(landingPage(), {headers: headers('text/html; charset=utf-8', {'cache-control': 'public, max-age=300'})});
  else if (LEGAL.has(path)) response = await legal(path, fetcher, ['nl', 'en', 'fr'].find(code => code === url.searchParams.get('lang')));
  else if (APP_PATHS.some(pattern => pattern.test(path))) return Response.redirect(path === '/app' ? APP_ORIGIN + '/' : APP_ORIGIN + path + url.search, 302);
  else if (path === '/robots.txt') response = new Response(`User-agent: *\nAllow: /\n`, {headers: headers('text/plain; charset=utf-8', {'cache-control': 'public, max-age=3600'})});
  else response = notFound();
  return request.method === 'HEAD' ? new Response(null, {status: response.status, headers: response.headers}) : response;
}

export default {fetch: request => handlePublicSite(request)};
