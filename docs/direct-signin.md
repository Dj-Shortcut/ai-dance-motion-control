# Google en Apple voor RIG-klanten

Een nieuwe klant kan Studio openen met ChatGPT, Google of Apple. De twee rechtstreekse opties verschijnen per aanbieder zodra die voor deze Site is ingesteld en de vrijgaveschakelaar aanstaat. Bij Android blijft de systeem­browser de aanmelding uitvoeren en geeft de bestaande eenmalige code de controle terug aan de app. Claude krijgt na het aanmelden een eigen toestemmingsscherm met leesrechten.

## Tegoed bij het juiste account houden

Wie al tegoed of video's heeft, meldt zich eerst op de gebruikelijke manier aan. Via **Account → Aanmeldmethoden** kiest de klant Google of Apple, bevestigt de nieuwe identiteit en gebruikt de eerder bij RIG ingestelde klantpasskey. Daarna openen beide methoden dezelfde video's en hetzelfde tegoed. Een klant die eerst zelfstandig met een nieuwe, ongekoppelde identiteit binnenkomt, krijgt een eigen leeg account. Een gelijke naam of hetzelfde e-mailadres geeft geen recht op een bestaande rekening. Een reeds toegewezen identiteit kan niet naar een tweede account worden verplaatst. De eigenaar en het Google Play-reviewaccount blijven op hun bestaande aanmeldroute.

Een nieuwe klant heeft voor de eerste aanmelding alleen de gekozen aanbieder nodig. Een extra methode aan een bestaande rekening koppelen vereist de klantpasskey. RIG controleert daarbij het domein, de gebruikersverificatie en een kort geldig eenmalig bewijs dat bij dit account, deze provider en deze koppelactie hoort. Het bewijs geeft geen generatie- of betalingsgoedkeuring. De website vraagt uitsluitend het OpenID-bereik voor identificatie. De database bewaart hashes van zowel de provider-identiteit als het sessiegeheim. Afmelden trekt de huidige RIG-browsersessie in. Andere apparaten hebben een afzonderlijke sessie.

## Voorbereiden per aanbieder

Gebruik de bestaande RIG-Site en het productieproject. Houd de terugkeeradressen voor directe login en de bestaande platformaanmelding afzonderlijk geregistreerd.

| Aanbieder | In te stellen terugkeeradres | Configuratie op de RIG-Site |
| --- | --- | --- |
| Google | `https://rig-motion-studio.shortcutcomputerguy.chatgpt.site/auth/callback/google` | OAuth-client van het type Web, `RIG_GOOGLE_CLIENT_ID` en geheim `RIG_GOOGLE_CLIENT_SECRET` |
| Apple | `https://rig-motion-studio.shortcutcomputerguy.chatgpt.site/auth/callback/apple` | Services ID bij een primaire App ID voor Sign in with Apple, `RIG_APPLE_CLIENT_ID`, `RIG_APPLE_TEAM_ID`, `RIG_APPLE_KEY_ID` en de geheime PEM-sleutel `RIG_APPLE_PRIVATE_KEY` |

Registreer het exacte domein en terugkeeradres per aanbieder. Voor Google moet het project het gebruik van het domein kunnen verantwoorden. Controleer bij merkverificatie of Google de bestaande Sites-hostnaam accepteert en test de toestemmingspagina met een gewone klant. [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect) · [Domeinen voor Google-aanmelding](https://developers.google.com/identity/verification/authentication-policy-compliance).

Voor Apple vermeldt de ontwikkelaarsdocumentatie een bijbehorende app in de App Store die ‘Log in met Apple’ gebruikt. Controleer dat de primaire App ID bij die app hoort en dat het webadres bij de Services ID is geregistreerd. Google kan onafhankelijk daarvan in gebruik worden genomen. [Vereisten voor de Apple-webauthenticatie](https://developer.apple.com/documentation/signinwithapple/configuring-your-environment-for-sign-in-with-apple) · [Registratie van de website bij Apple](https://developer.apple.com/help/account/capabilities/configure-sign-in-with-apple-for-the-web/).

## Vrijgave

De eerste vrijgave is voor Google. Stel Apple-login in bij de iOS-release. De Claude-toestemmingspagina toont uitgelogde klanten dezelfde beschikbare aanmeldmethoden als Studio. Na de aanmelding komt de klant terug bij dezelfde aanvraag en kiest die **Toegang geven** of **Annuleren**.

1. Maak een verifieerbare back-up van de bestaande productie-D1 en noteer de huidige versies van Site, relay en private Worker. Controleer de bestaande tenant, de geconfigureerde eigenaars-ID en de reviewerconfiguratie. Pas de toevoegende migratie `web/production-migrations/0030_social_signin.sql` toe op dezelfde database als de bestaande klantpasskeys. Ze verandert geen saldo.
2. Publiceer de drie componenten op hun bestaande adressen met de functie uit. Bewaar op de Site een afzonderlijk willekeurig geheim van 32 bytes als 64 hextekens in `RIG_SOCIAL_COOKIE_KEY`. Configureer per aanbieder de waarden uit de tabel. Gebruik de geheime instellingen van de hosting voor sleutels, buiten broncode, logs en taakbeschrijvingen. De publieke relay heeft uitsluitend zijn bestaande verbinding met de private Worker nodig.
3. Zet `RIG_SOCIAL_LOGIN_ENABLED=yes` eerst op de private Worker en relay. Verifieer dat de bestaande hosted login en rekening werken. Test de Site met dezelfde instellingen in een afgeschermde vrijgave voordat je de publieke aanmeldkeuzes inschakelt.
4. Controleer in een schoon browserprofiel zonder ChatGPT-account de zichtbare knoppen, de echte toestemmingspagina, de terugkeer en een tweede login. Controleer Google op desktop en Android en Apple ook in Safari. De hosting moet gasten toelaten, de hostgebonden cookies van de Site doorgeven en de Apple POST accepteren. Controleer in de logging dat tokens, cookies, sleutels en callbackcodes niet worden vastgelegd.
5. Test met een gewoon bestaand account met een gekend saldo: koppelen via de klantpasskey, afmelden, via de nieuwe methode terugkeren en hetzelfde saldo en dezelfde eigen video's terugzien. Controleer met een tweede account dat het eigen saldo gescheiden blijft. Controleer ook de Android-terugkeer en de apart aangevraagde Claude-toestemming. Hiervoor hoeft niemand iets te kopen of een video te starten.
6. Publiceer de beproefde Site-configuratie. Om de functie uit te zetten schakel je haar op de Site en de private Worker uit. Trek bij een incident openstaande directe sessies in voordat je de functie weer aanzet. Behoud bij rollback de bestaande identiteitskoppelingen, zodat klanten bij hervatting hun oorspronkelijke rekening terugkrijgen.
