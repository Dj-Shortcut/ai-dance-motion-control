# Apple-app en de bestaande RIG-server

## Netwerkverzoeken in de lokale Apple-build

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
| Bestanden | `POST /assets` per voorbereide kopie, alleen na eenmalige toestemming. Foto, videofragment en uitsluitend bij **In de video** een gezichtsuitsnede. |
| Prijs | `POST /generation-quotes` met de bestands-ID's en de gekozen instellingen. De app verwerkt alleen de prijsopgave. |
| Afmelden | `POST /auth/logout` trekt de actieve sessie in. Als de server niet bereikbaar is, meldt de app dat alleen lokaal is afgemeld. |

Alle API-verzoeken van de app gaan naar `https://rig-api.shortcut-computerguy.workers.dev/api/native`, zonder cookies, redirects of URL-cache. De browser verzorgt de aanmelding op de RIG-site. De native sessie behoudt de bestaande accountrechten. De Apple-client bevat geen route om een opdracht te starten of te betalen. Er is geen nieuwe serverrol. De app bewaart de aanmelding alleen in het geheugen. Na afsluiten zonder afmelden kan de onbereikbare serversessie nog maximaal dertig dagen geldig zijn.

De handmatige route toont een beveiligd invoerveld. Plakken of op de Mac een link slepen vult alleen het veld. Pas na bevestiging controleert de app de link. De hulppagina op het terugkeeradres verbruikt de code niet. De app controleert exact de bestaande callback, code, state en geldigheid voordat hij de code inwisselt. Voor automatische HTTPS-terugkeer is een [door Apple gecontroleerde domeinkoppeling](https://developer.apple.com/documentation/authenticationservices/aswebauthenticationsession/callback/https%28host%3Apath%3A%29) nodig.

## Terugkeer uit de browser op Apple

De lokale testversie gebruikt standaard de handmatige terugkeer. De aanmeldknop op de site heet in een herkende Apple-browser **Doorgaan naar RIG**. De browser toont daarna **Open RIG**. Er wordt geen verzoek naar een andere telefoon gestuurd.

De Apple-client heeft een afzonderlijk pad voor [HTTPS-terugkeer](https://developer.apple.com/documentation/authenticationservices/aswebauthenticationsession/callback/https%28host%3Apath%3A%29) via de systeembrowser. Na **Open RIG** krijgt de app dan de vaste HTTPS-link van de lopende aanmelding. De app controleert dezelfde host, het pad, de code en de willekeurige waarde van de aanvraag als bij handmatig plakken. Alleen de lopende aanvraag kan haar eigen code met PKCE inwisselen. Na annuleren of verlopen mag ook een late fout de volgende poging niet beëindigen.

Voor activering zijn drie afzonderlijke stappen nodig.

1. Verifieer de ondertekende app-ID per platform. Sta de [domeinkoppeling](https://developer.apple.com/documentation/xcode/supporting-associated-domains) toe in het profiel en de ondertekende app met `com.apple.developer.associated-domains` en de waarde `webcredentials:rig-motion-studio.shortcutcomputerguy.chatgpt.site`. Neem geen fictieve ID of lokale test-ID over.
2. De site moet op `/.well-known/apple-app-site-association` publiek JSON met de toegelaten app-ID’s in `webcredentials.apps` aanbieden. Controleer status 200 zonder omleiding en de exacte ID’s. Dit is een afzonderlijke publicatie. Er is geen wijziging aan de Android-koppeling nodig.
3. Gebruik pas daarna in een besloten Apple-build de Swift-compilatievoorwaarde `RIG_APPLE_HTTPS_LOGIN`. Vanaf iOS 17.4 en macOS 14.4 opent de aanmelding dan een systeemsessie. De handmatige route blijft beschikbaar. Controleer op beide platformen eerst de echte terugkeer, annulering, herhaling, accountreferentie, het saldo en de laatst bekende video. De lokale proeven met een nagebootst antwoord bewijzen geen domeinkoppeling.

Bij een onmiddellijke annulering met een foutreden van het systeem laat RIG een melding zien. Een gewone annulering zonder foutreden blijft stil. Controleer bij problemen met het domein zowel de site als de versie op Apples distributienetwerk, met en zonder gzip. De antwoorden kunnen op verschillende momenten vernieuwen. Vergelijk de inhoud met de rechten van de ondertekende app. Deel nooit de inloglink of een aanmeldcode.

## Toegang op de verschillende platformen

- **Web** gebruikt de sessiecookie van de site en controleert het account via `/api/session`. Bij een accountwissel vervallen oude antwoorden. Zie [native-site-auth.mjs](../web/frontend/multiuser/native-site-auth.mjs).
- **Android** opent `/native/signin` in de systeembrowser met PKCE S256 en willekeurige `state`. Na toestemming controleert de app de vaste HTTPS-terugkeerlink en de staat. De eenmalige code en verifier gaan naar `POST /auth/exchange`. Het intrekbare bearer-token hoort bij de bestaande RIG-gebruiker. Controleer `GET /session` en trek de sessie bij afmelden in met `POST /auth/logout`. Zie [RigLoginManager.kt](../android/app/src/main/java/dev/andyarijs/rig/data/RigLoginManager.kt) en [native-auth.mjs](../web/native-auth.mjs).
- **Vóór distributie** zijn automatische terugkeer naar de app en veilige sessieopslag in de sleutelhanger nog open. Voor betalen of genereren is ook een eigen goedgekeurde passkey-route nodig. [native-api.mjs](../web/native-api.mjs) bepaalt `nativeSecurityReady` nu aan de hand van Android. [native-passkey.mjs](../web/native-passkey.mjs) vertrouwt bij native verzoeken alleen de Android-herkomst. Handhaaf apparaatverificatie en de scheiding tussen eigenaars en klanten. Neem geen cookies, providersleutels of identiteit uit een andere app over.

## Van voorbeeld tot serverprijs op iPhone en Mac

Zonder aanmelding gebruikt de demo uitsluitend `LocalServer` in [Studio.swift](Studio/Studio.swift). De aangemelde route heeft een aparte bevestiging en stopt bij de prijs. De demo kan een fout bij de serveraanvraag niet opvangen met een lokaal resultaat.

1. **Toestemming.** `reviewForUpload()` legt de bestanden, uitsneden, beginpositie, duur en kwaliteit vast. `takeConsent()` controleert de keuze en verbruikt de toestemming voor één aanvraag, ook als de voorbereiding mislukt. [AccountModel.swift](Studio/AccountModel.swift) blokkeert een tweede lopende aanvraag en negeert late antwoorden na annuleren of afmelden.
2. **Lokale voorbereiding.** [QuoteMedia.swift](Studio/QuoteMedia.swift) zet de foto rechtop en maakt van de uitsnede een JPEG. De uitsnede moet minstens 340 × 340 pixels meten met een verhouding van 0,4 tot 2,5. Het gekozen fragment wordt een MP4 met H.264 en eventueel AAC-geluid. Alleen bij **In de video** controleert Vision het gezicht en komt er een extra JPEG uit de gekozen uitsnede bij. Dan moet de video-uitsnede minstens 720 × 720 pixels meten en de bron 23–60 beelden per seconde bevatten. Alle kopieën zijn vóór de eerste upload klaar. Elke kopie mag maximaal 16 MiB groot zijn.
3. **Accountcontrole.** De app haalt sessie, configuratie en recente opdrachten opnieuw op. Een geblokkeerd account, onvoldoende klanttegoed, een lopende opdracht of een gewijzigde financieringswijze verhindert de upload. Het [vaste product](../web/fixed-products.mjs) moet actief zijn en overeenkomen met de verwachte duur en prijssoort. Ook `nativeSecurityReady` moet waar zijn. Deze vlag zegt niets over ondersteuning voor een Apple-passkey.
4. **Upload.** [ServerQuote.swift](Studio/ServerQuote.swift) volgt [RigApi.kt](../android/app/src/main/java/dev/andyarijs/rig/data/RigApi.kt). De app stuurt per bestand de voorbereide bytes met `Content-Type`, `Content-Length`, `X-Rig-Asset-Kind` en de SHA-256 van die bytes in `X-Rig-Native-Body-Sha256`. Bij video komen `X-Rig-Duration-Seconds` en `X-Rig-Keep-Sound: true` erbij. Elk antwoord moet HTTP 201, een eigen geldige ID, de juiste soort en `ready` bevatten. Bij video controleert de app ook de gemeten duur.
5. **Prijsopgave.** De app stuurt de ID's en instellingen naar `/generation-quotes`. Ze controleert in het antwoord met HTTP 201 het product, de gemeten en aangerekende seconden, de financiering, de prijs en de vervaltijd. Voor **In de video** moet de server ook `transferPolicy` en `transferConsentRequired` bevestigen. Klanten zien 1 video voor Standaard (3–9 s) of 2 video's voor Pro en In de video (3–10 s). Voor de eigenaar gebruikt de app uitsluitend de USD-raming van de server.

De [native serverroute](../web/native-api.mjs) haalt bij een geldige offerte intern een bevestigingstoken op. De Apple-app negeert dit token en de `idempotencyKey`. `ServerQuote` bewaart alleen de prijs en vervaltijd. De toestemming voor upload geldt uitsluitend voor de prijsaanvraag. De app heeft geen startknop voor een echte opdracht en verstuurt geen `POST /generations`.

## Foutmeldingen en herstel

De app herhaalt geen upload of prijsaanvraag automatisch. Bestandsvoorbereiding kan al meetellen voor de [voorbereidingslimieten](../web/preparation-budget.mjs), ook als de prijsopgave uitblijft. Annuleren wist geen bestanden die de server al heeft ontvangen. Voor een volgende poging is opnieuw toestemming nodig.

HTTP 401 vraagt opnieuw aanmelden. Bij 402 is er onvoldoende tegoed. Voor 429 onderscheidt de app de daglimiet, de voorbereidingsruimte bij het tegoed en een algemene beperking. Onbekende antwoorden leveren een algemene melding op. De app toont geen onbewerkte servertekst. De [offline integratieproef](Integration/README.md) gebruikt de lokale native routes met een nagebootste mediadienst.

Herstel van een onzekere **generatiestart** valt buiten de Apple-build. Zie voor de bestaande afhandeling op Android en web [RigRepository.kt](../android/app/src/main/java/dev/andyarijs/rig/data/RigRepository.kt) en [generation-ui.js](../web/frontend/multiuser/generation-ui.js).
