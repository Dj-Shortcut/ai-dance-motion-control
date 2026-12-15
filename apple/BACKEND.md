# Apple-app en de bestaande RIG-server

## Werkende koppeling in de lokale Apple-build

De Apple-app gebruikt alleen de bestaande native RIG-routes. Zie [AccountAPI.swift](Studio/AccountAPI.swift), [AccountModel.swift](Studio/AccountModel.swift) en [AccountMovie.swift](Studio/AccountMovie.swift). De app doet uitsluitend de volgende verzoeken.

| Doel | Verzoek |
| --- | --- |
| Browser | `GET https://rig-motion-studio.shortcutcomputerguy.chatgpt.site/native/signin` met `flow=app-link-v1`, PKCE S256 en state. De gebruiker bevestigt op de bestaande site. |
| App-sessie | `POST /auth/exchange` met code en codeVerifier. Eenmalig, geen automatische herhaling in de app. |
| Account | `GET /session`. Account-ID moet overeenkomen met de sessie uit de uitwisseling. |
| Soort saldo | `GET /video-config?referencePair=1`. Alleen op 400/404 volgt de oudere variant met `promptEdit=1` en eventueel zonder parameters. |
| Eigenaar | Bij `owner-provider` uitsluitend `GET /provider-balance` voor het actuele USD-saldo. Bij ontbrekende of ongeldige gegevens geen bedrag. Bij `credits` hele video's via de EUR-boekhouding uit de sessie. |
| Mijn video's | `GET /generations/recent` geeft de meest recente opgeslagen opdracht of null. De client begrijpt ook lijsten. Er is nu geen API voor een volledige galerij. Geen polling van de statusroute die een actieve provideropdracht kan afhandelen. |
| Afspelen | `GET /generations/{uuid}/video` op verzoek. Alleen de vaste route, met servercontrole op eigenaar en voltooiing. Maximaal 150 MiB MP4 in een tijdelijk bestand. De speler ontvangt uitsluitend een lokale bron. |
| Afmelden | `POST /auth/logout` trekt de actieve sessie in. Als de server niet bereikbaar is, meldt de app dat alleen lokaal is afgemeld. |

Alle app-verzoeken gaan naar `https://rig-api.shortcut-computerguy.workers.dev/api/native`, zonder cookies, redirects of URL-cache. Dit is een normale native sessie met de bestaande accountrechten. De beperking tot lezen van accountgegevens en video's zit in de Apple-client. Er is geen nieuwe serverrol. De app bewaart de aanmelding alleen in het geheugen. Na afsluiten zonder afmelden kan de onbereikbare serversessie nog maximaal dertig dagen geldig zijn.

De handmatige route toont een beveiligd invoerveld. Plakken of op de Mac een link slepen vult alleen het veld. Pas na bevestiging controleert de app de link. De hulppagina op het terugkeeradres verbruikt de code niet. De app controleert exact de bestaande callback, code, state en geldigheid voordat hij de code inwisselt. Voor automatische HTTPS-terugkeer is een [door Apple gecontroleerde domeinkoppeling](https://developer.apple.com/documentation/authenticationservices/aswebauthenticationsession/callback/https%28host%3Apath%3A%29) nodig.

## Terugkeer uit de browser op Apple

De lokale testversie gebruikt standaard de handmatige terugkeer. De aanmeldknop op de site heet in een herkende Apple-browser **Doorgaan naar RIG**. De browser toont daarna **Open RIG**. Er wordt geen verzoek naar een andere telefoon gestuurd.

De Apple-client heeft een afzonderlijk pad voor [HTTPS-terugkeer](https://developer.apple.com/documentation/authenticationservices/aswebauthenticationsession/callback/https%28host%3Apath%3A%29) via de systeembrowser. Na **Open RIG** krijgt de app dan de vaste HTTPS-link van de lopende aanmelding. De app controleert dezelfde host, het pad, de code en de willekeurige waarde van de aanvraag als bij handmatig plakken. Alleen de lopende aanvraag kan haar eigen code met PKCE inwisselen. Na annuleren of verlopen mag ook een late fout de volgende poging niet beëindigen.

Voor activering zijn drie afzonderlijke stappen nodig.

1. Verifieer de ondertekende app-ID per platform. Sta de [domeinkoppeling](https://developer.apple.com/documentation/xcode/supporting-associated-domains) toe in het profiel en de ondertekende app met `com.apple.developer.associated-domains` en de waarde `webcredentials:rig-motion-studio.shortcutcomputerguy.chatgpt.site`. Neem geen fictieve ID of lokale test-ID over.
2. De site moet op `/.well-known/apple-app-site-association` publiek JSON met de toegelaten app-ID’s in `webcredentials.apps` aanbieden. Controleer status 200 zonder omleiding en de exacte ID’s. Dit is een afzonderlijke publicatie. Er is geen wijziging aan de Android-koppeling nodig.
3. Gebruik pas daarna in een besloten Apple-build de Swift-compilatievoorwaarde `RIG_APPLE_HTTPS_LOGIN`. Vanaf iOS 17.4 en macOS 14.4 opent de aanmelding dan een systeemsessie. De handmatige route blijft beschikbaar. Controleer op beide platformen eerst de echte terugkeer, annulering, herhaling, accountreferentie, het saldo en de laatst bekende video. De lokale proeven met een nagebootst antwoord bewijzen geen domeinkoppeling.

Bij een onmiddellijke annulering met een foutreden van het systeem laat RIG een melding zien. Een gewone annulering zonder foutreden blijft stil. Controleer bij problemen met het domein zowel de site als de versie op Apples distributienetwerk, met en zonder gzip. De antwoorden kunnen op verschillende momenten vernieuwen. Vergelijk de inhoud met de rechten van de ondertekende app. Deel nooit de inloglink of een aanmeldcode.

De overige stappen hieronder beschrijven toekomstig werk. Ze zijn geen netwerkfuncties in deze Apple-build.

## Aanmelden en toegang

- **Web** gebruikt de sessiecookie van de site en controleert het account via `/api/session`. Bij een accountwissel vervallen oude antwoorden. Zie [native-site-auth.mjs](../web/frontend/multiuser/native-site-auth.mjs).
- **Android** opent `/native/signin` in de systeembrowser met PKCE S256 en willekeurige `state`. Na toestemming controleert de app de vaste HTTPS-terugkeerlink en de staat. De eenmalige code en verifier gaan naar `POST /auth/exchange`. Het intrekbare bearer-token hoort bij de bestaande RIG-gebruiker. Controleer `GET /session` en trek de sessie bij afmelden in met `POST /auth/logout`. Zie [RigLoginManager.kt](../android/app/src/main/java/dev/andyarijs/rig/data/RigLoginManager.kt) en [native-auth.mjs](../web/native-auth.mjs).
- **Vóór distributie** zijn automatische terugkeer naar de app en veilige sessieopslag in de sleutelhanger nog open. Voor betalen of genereren is ook een eigen goedgekeurde passkey-route nodig. [native-api.mjs](../web/native-api.mjs) bepaalt `nativeSecurityReady` nu aan de hand van Android. [native-passkey.mjs](../web/native-passkey.mjs) vertrouwt bij native verzoeken alleen de Android-herkomst. Handhaaf apparaatverificatie en de scheiding tussen eigenaars en klanten. Neem geen cookies, providersleutels of identiteit uit een andere app over.

## Van bestanden tot bevestiging

1. Lees `GET /video-config?referencePair=1`. Bij een oudere route (400/404) probeert Android `?promptEdit=1`. Toon alleen aangeboden [vaste producten](../web/fixed-products.mjs). Standaard kost 1 video (3–9 s), Pro en In de video kosten 2 video's (3–10 s).
2. Controleer privacytoestemming en bereid de gekozen uitsnede en het fragment lokaal voor. Android vereist voor de foto minimaal 340 × 340 px en een verhouding van 0,4 tot 2,5. Alleen bij In de video controleert het vooraf het gezicht, bereidt het een extra gezichtsuitsnede voor en controleert het de video op minimaal 720 px aan de korte zijde en 23–60 beelden/s. Zie [RigViewModel.kt](../android/app/src/main/java/dev/andyarijs/rig/RigViewModel.kt) en [RigModels.kt](../android/app/src/main/java/dev/andyarijs/rig/data/RigModels.kt).
3. Stuur per bestand de voorbereide JPEG- of MP4-bytes naar `POST /assets` (Android maximaal 16 MiB per bestand). Zet `X-Rig-Asset-Kind` en `X-Rig-Native-Body-Sha256` over exact die bytes, voor video ook `X-Rig-Duration-Seconds` en `X-Rig-Keep-Sound`. Vereis een geldige ID en `ready`. De webclient kan bestandsstatus opvragen, de native route biedt dat niet. Zie [RigApi.kt](../android/app/src/main/java/dev/andyarijs/rig/data/RigApi.kt).
4. Vraag via `POST /generation-quotes` de serverprijs op voor die bestands-ID's, kwaliteit en opties. Controleer account, saldo, product, duur, bedrag, financiering en geldigheid opnieuw. Elke wijziging maakt de offerte ongeldig. Neem bij In de video de bevestigde `transferPolicy` over in `transferConsent`.
5. Alleen een uitdrukkelijke bevestiging met het vereiste apparaatbewijs mag `POST /generations` starten. Bewaar vóór verzending per gebruiker de offerte-ID en `idempotencyKey` duurzaam. Stuur de bijbehorende `approvalToken` en het bewijs mee. Blokkeer dubbel starten.

## Herstel en foutmeldingen

- Bij onzekere verzending eerst `POST /generation-intents/{idempotencyKey}/reconcile` met `quoteId`. Bij bekende opdracht gebruik je `GET /generations/{id}`. Alleen na `completed` mag het eigen resultaat via `GET /generations/{id}/video` worden opgehaald. Bij `failed` blijft de afhandeling open tot de server `refundConfirmed` of `finalizationConfirmed` bevestigt. Zie [RigRepository.kt](../android/app/src/main/java/dev/andyarijs/rig/data/RigRepository.kt) en [generation-ui.js](../web/frontend/multiuser/generation-ui.js).
- Een 401 van de actieve sessie vraagt opnieuw aanmelden. Onderscheid onvoldoende tegoed bij een offerte van een weigering tijdens bestandsvoorbereiding. Bij 429 kunnen de daglimiet en de totale ruimte bij het tegoed verschillende vervolgstappen vereisen. Vertaal bekende meldingen en gebruik een veilige algemene tekst bij onbekende antwoorden. Toon geen ruwe fout, URL, token of bestandsnaam uit een serverbericht. Zie [preparation-budget.mjs](../web/preparation-budget.mjs) en [RigMessage.kt](../android/app/src/main/java/dev/andyarijs/rig/RigMessage.kt).
