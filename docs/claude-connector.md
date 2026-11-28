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
  `rig_get_generation`, `rig_get_recent_generation`. Geen upload, prijsopgave,
  uitnodiging of bevestiging.
- De vijf tools lezen het saldo uit de eigen RIG-sessie, de videomogelijkheden en de opgeslagen opdrachtstatus. Het opvragen van de status laat het tegoed en de videoverwerking ongemoeid. Een connectortoken wordt door de Android-API en de Site-routes geweigerd.
- Codes en tokens staan alleen gehasht in D1. Het Play-reviewaccount kan niet
  koppelen.
- `POST /oauth/revoke` trekt een koppeling in, ook na het vernieuwen van een token. Hergebruik van een vervangen vernieuwingstoken sluit die koppeling af. Een knop daarvoor in het
  accountvenster van Studio bestaat nog niet.

## Activeren (pas na akkoord van de eigenaar)

1. Voer `web/production-migrations/0029_connector_oauth.sql` uit op de
   productie-D1.
2. Zet `RIG_CONNECTOR_ENABLED=yes` op de private worker, de publieke relay en
   de Site.
3. Voeg in Claude onder **Customize → Connectors → Add custom connector** de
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

Voor een knop die de connector in één klik toevoegt is een vermelding in de
Connectors Directory van Anthropic nodig. Tot dan is handmatig toevoegen met
de server-URL de enige weg.
