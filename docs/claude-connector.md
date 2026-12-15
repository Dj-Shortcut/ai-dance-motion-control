# Claude-connector

Een klant kan zijn bestaande RIG-account aan Claude koppelen. Claude kan daarna
het tegoed bekijken, zien wat RIG kan maken, RIG Studio openen en de status van
eigen video's opvragen. Bestanden kiezen, de prijs bekijken en bevestigen,
betalen en een video starten blijven in RIG Studio of de Android-app.

Voor publieke activering stel je `RIG_CONNECTOR_ENABLED=yes` in. Volg voor een besloten proef met één bestaande klant de [instructies voor de Google-aanmeldproef](direct-signin.md). In de proef blijven de publieke koppelknoppen verborgen.

## Hoe het werkt

Het is dezelfde opzet als de Android-login, met de standaard die Claude verwacht
(OAuth 2.1, autorisatiecode met PKCE):

1. Claude vraagt `https://rig-api.shortcut-computerguy.workers.dev/mcp` op en
   krijgt `401` met een verwijzing naar de discovery-metadata.
2. Claude registreert zich (`/oauth/register`) en stuurt de klant naar
   `/connect/authorize` op de RIG-site.
3. De klant meldt zich aan met zijn bestaande account en kiest **Toegang geven**.
4. Claude wisselt de eenmalige code in (`/oauth/token`) voor een toegangstoken
   van een uur en een verversingstoken van dertig dagen dat bij elk gebruik
   wordt vervangen.

Er komt geen nieuw accountsysteem bij. Een connectortoken hoort bij dezelfde
Sites-identiteit, dezelfde wallet en dezelfde opdrachten.

## Grenzen

- Een code gaat alleen naar `https://claude.ai/api/mcp/auth_callback`,
  `https://claude.com/api/mcp/auth_callback` of, voor Claude Code, naar
  `http://localhost:<poort>/callback` en `http://127.0.0.1:<poort>/callback`.
  Registratie kan die lijst niet verruimen.
- Tools: `rig_get_account`, `rig_get_capabilities`, `rig_open_studio`,
  `rig_get_generation`, `rig_get_recent_generation`. Geen uitnodiging,
  bevestiging, betaling of start. Upload en prijsopgave alleen via het
  RIG-paneel en alleen met `RIG_CLAUDE_VIDEO_ENABLED=yes` (zie hieronder).
- De vijf tools lezen het saldo uit de eigen RIG-sessie, de videomogelijkheden en de opgeslagen opdrachtstatus. Het opvragen van de status laat het tegoed en de videoverwerking ongemoeid. Een connectortoken wordt door de Android-API en de Site-routes geweigerd.
- Codes en tokens staan alleen gehasht in D1. Het Play-reviewaccount kan niet
  koppelen.
- `POST /oauth/revoke` trekt een koppeling in, ook na het vernieuwen van een token. Hergebruik van een vervangen vernieuwingstoken sluit die koppeling af. Een knop daarvoor in het
  accountvenster van Studio bestaat nog niet.

## Een video maken vanuit Claude (schakelaar `RIG_CLAUDE_VIDEO_ENABLED`)

Staat standaard uit. Met de schakelaar aan krijgt Claude één extra tool,
`rig_make_video`. Die opent in het gesprek een RIG-paneel (MCP App,
`ui://rig/make-video.html`):

1. **In Claude:** de klant kiest "Op je foto · Standaard" of "· Pro", één foto en
   één dansvideo, het begin en de lengte, en geeft toestemming (dezelfde tekst
   als in Studio). Bestanden uit het gesprek zelf gaan niet mee.
2. Het paneel bereidt de bestanden voor met Studio's eigen `media.js`
   (JPG van maximaal 1280 px, MP4-fragment). Kan de browser geen MP4 opnemen en
   is het origineel hoogstens 16 MB, dan knipt RIG het fragment op de server.
3. Per bestand vraagt het paneel een **eenmalige uploadlink** (`rig_prepare_upload`,
   alleen zichtbaar voor het paneel). De link is tien minuten geldig, hoort bij
   één gebruiker en de koppeling die hem maakte, en bij precies dat bestand
   (type, grootte, SHA-256) en fragment. Er staan hoogstens vier open links en
   dertig per uur per gebruiker. Alleen een hash van de link staat in D1
   (`rig_connector_uploads`, migratie 0032).
4. Het paneel stuurt het bestand rechtstreeks naar
   `POST /connector/uploads/<link>` op de relay. Dat is de enige connectorroute
   die een andere herkomst toelaat (CORS `*`, zonder cookies of
   identiteitsheaders). De private worker gebruikt de link één keer, controleert
   dat de koppeling nog actief is en stuurt het bestand ondertekend als die
   gebruiker naar de gewone `/api/assets`. De SHA-256 maakt deel uit van die
   handtekening, dus andere bytes komen niet binnen. De gewone
   voorbereidingslimieten en de regel "eerst tegoed" blijven gelden.
5. `rig_quote_video` (alleen paneel) vraagt de gewone prijsopgave aan, met
   Studio's vaste foto-instructie. Het paneel toont de prijs in video's en het
   resterende tegoed. Er wordt niets gestart, goedgekeurd of betaald.
6. **In RIG:** de knop opent `https://…chatgpt.site/#rig-claude-quote=<id>`. Het
   fragment gaat naar geen enkele server. Studio leest met de nieuwe route
   `GET /api/generation-quotes/<id>` alleen een eigen, niet-verlopen
   foto-prijsopgave en toont het gewone bevestigingsvenster. Net als bij een
   prijs uit Studio zelf geven de native API en de Site-proxy daarbij een
   eenmalige prijsbevestiging voor die gebruiker. **Start mijn video** vraagt
   zoals altijd de passkey (Face ID, vingerafdruk of schermcode).
7. Daarna kan Claude de video volgen met `rig_get_recent_generation`.

"In de video" (video-swap) zit er bewust niet in: die vraagt de gezichtscontrole
en de toestemming voor tijdelijke links in Studio.

Bekende grens: is de klant in die browser nog niet aangemeld bij RIG en raakt
het fragment kwijt tijdens het aanmelden, dan drukt de klant na het aanmelden
opnieuw op **Bevestig in RIG** in Claude. De prijs blijft tien minuten geldig.

## Activeren (pas na akkoord van de eigenaar)

1. Voer `web/production-migrations/0029_connector_oauth.sql` uit op de
   productie-D1.
2. Zet `RIG_CONNECTOR_ENABLED=yes` op de private worker, de publieke relay en
   de Site.
3. Alleen voor video's maken vanuit Claude: voer
   `web/production-migrations/0032_connector_uploads.sql` uit en zet
   `RIG_CLAUDE_VIDEO_ENABLED=yes` op de private worker en de publieke relay.
   De Site heeft de nieuwe Studio-code nodig (prijs openen vanuit Claude).
4. Voeg in Claude onder **Customize → Connectors → Add custom connector** de
   server-URL `https://rig-api.shortcut-computerguy.workers.dev/mcp` toe en
   test met een gewoon RIG-account, niet het eigenaarsaccount.

Met de schakelaar aan toont het aanmeldscherm en het startscherm de secundaire
actie **Koppel met Claude**, die naar de installatie-instructies op
`/connect/claude` gaat (Nederlands, Engels en Frans).

## Getest en nog open

Lokaal getest met de echte private worker in workerd en D1: discovery,
registratie, toestemming, tokenwissel, verversen, intrekken, de vijf tools en
de weigeringen. Niet getest: een echte koppeling vanuit Claude tegen de
gedeployde dienst. Die stap kan pas na activatie.

Video maken vanuit Claude is lokaal getest: de private worker en D1 in workerd
(eenmalige links, verkeerde bytes, verlopen of ingetrokken koppeling, limieten,
de prijsopgave zonder starten), de relay (CORS, geen doorgegeven
identiteitsheaders), de nieuwe prijsroute en het paneel tegen een nagebootste
Claude-host. Niet getest: het paneel in de echte Claude-app (bestandskiezer,
MP4-opname in de sandbox, `ui/open-link`) en een echte betaalde video.

Voor een knop die de connector in één klik toevoegt is een vermelding in de
Connectors Directory van Anthropic nodig. Tot dan is handmatig toevoegen met
de server-URL de enige weg.
