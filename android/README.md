# RIG voor Android

Zelfstandige Android-app in Kotlin/Jetpack Compose, pakket `dev.andyarijs.rig`,
versie `0.2.14` (code `16`), Android 9 of nieuwer. De schermen, bestandskeuze,
fragmentkeuze, videoweergave, uitsnijden en prijsbevestiging zijn native.
Er is geen WebView of Trusted Web Activity in de actieve app.
iOS is een latere client van dezelfde servercontracten.

## Bouwen

Gebruik JDK 17, Android SDK 36 en de opgenomen Gradle-wrapper:

```sh
./gradlew :app:testDebugUnitTest :app:testReleaseUnitTest :app:assembleDebug :app:lintRelease :app:bundleRelease
./gradlew :app:assembleDebugAndroidTest
```

Het test-APK staat in `app/build/outputs/apk/debug/`. De releasebundel is zonder
externe ondertekening ongetekend en niet geschikt als bewijs van Play-publicatie.
Sleutels en lokale SDK-instellingen horen buiten Git. De oude vendored
browser-helpermodule is historische bron en wordt niet meer gebouwd of gebruikt.

## Release-optimalisatie

De release gebruikt R8 met code-optimalisatie, verkorte namen en het verwijderen
van ongebruikte code en resources. AGP is vastgezet op `8.11.1`; de standaard
`proguard-android-optimize.txt` en de regels van de gebruikte libraries blijven
actief. RIG voegt geen algemene keep-regels toe en schakelt de drie
optimalisaties niet uit.
Debug-builds blijven leesbaar en ongeoptimaliseerd.

Bewaar bij elke uitgebrachte bundel ook `app/build/outputs/mapping/release/`,
met name `mapping.txt`: het bestand hoort bij precies die build en maakt
crashmeldingen leesbaar. De AAB bevat de mapping en R8-metadata voor Play.
`ndk.debugSymbolLevel` is `SYMBOL_TABLE`; beschikbare native symbolen worden
meegenomen. Sommige libraries leveren al gestripte `.so`-bestanden; ontbrekende
symbolen daarvan kan RIG niet terugmaken.

Controleer de gebouwde bundel en de bijbehorende mapping met:

```sh
python3 -m unittest discover -s scripts -p 'test_release_optimization.py'
python3 scripts/check-release-optimization.py app/build/outputs/bundle/release/app-release.aab app/build/outputs/mapping/release
```

De controle vergelijkt de ingebedde mapping byte voor byte, vereist R8-metadata,
werkelijk verkorte RIG-klassen en verwijderde code, weigert uitgeschakelde
optimalisaties en controleert beschikbare native symbolen. CI bewaart de
bijbehorende diagnostiek samen met de ongetekende bundel. DEX-bytes zijn direct
gemeten; officiële Play-percentages kun je afzonderlijk meten met
`android --no-metrics analyze --analysis=optimization app-release.aab`.
De metingen van de lokale kandidaat staan in
[het optimalisatieverslag](../docs/android-dex-optimization.md).

Een geslaagde build en unit-tests bewijzen nog geen werkende geoptimaliseerde
telefoonrelease. Controleer op de uiteindelijke Play-build apart: starten,
ChatGPT-aanmelding/terugkeer, sessieherstel, passkey, Google-aankoop/herstel,
foto-/4K-fragmentvoorbereiding en video afspelen/bewaren. Een echte aankoop of
Fal-generatie vereist een afzonderlijk goedgekeurde proef.

Bronnen (gecontroleerd op 26 november 2026):
[R8 inschakelen](https://developer.android.com/topic/performance/app-optimization/enable-app-optimization),
[DEX-metingen](https://developer.android.com/google/play/vitals/code-optimization),
[native symbolen](https://developer.android.com/build/include-native-symbols).

In `0.2.5` kun je bij ‘Waar gebeurt het?’ al vóór het aanmelden ‘In de video’
kiezen. Bij het aanmelden controleert de app welke videobewerking je account
mag gebruiken. Je keuze blijft bewaard tot je zelf een andere plek kiest.

Sinds `0.2.4` bewaart de voortgangsweergave de toestand van haar eigen renderbeurt: een oude
tekencallback leest geen inmiddels gewiste voortgang uit de volgende toestand.
De NullPointerException is vóór de correctie gereproduceerd in de gecompileerde
`0.2.2`-callback en blijft na de correctie uit bij vier toestandsovergangen.
Een Android-test controleert daarnaast dat een afgewezen bevestigingsaanvraag
de app, prijs en selectie bewaart en geen generatie verstuurt. Dit bewijst nog
niet dat dit de enige oorzaak van de gemelde Redmi-crash was.

Een gewone update over de bestaande telefooninstallatie vereist hetzelfde
ondertekeningscertificaat. De oorspronkelijke ontwikkelsleutel is momenteel
niet teruggevonden; gebruik daarom geen nieuw gegenereerde debug-APK als
telefoonupdate. Er is inmiddels een nieuwe blijvende uploadsleutel met een
geverifieerde private kopie op dezelfde Mac. Deze sleutel en de wachtwoorden
staan buiten Git en tijdelijke mappen. Google Play beheert een afzonderlijke
app-ondertekeningssleutel. De eigenaar heeft de eenmalige herinstallatie
goedgekeurd; er is nog geen telefoon verwijderd of vervangen.

## Aanmelden en beveiliging

De externe ChatGPT/Sites-aanmelding en de openbare privacyinformatie openen een
browser. Na de aanmelding komt de gebruiker via een geverifieerde HTTPS App Link
terug in de native app. De vaste host is met het exacte pakket en
ondertekeningscertificaat verbonden. Een eenmalige code, PKCE en een controle van
de bewaarde state verbinden de aanmelding met precies dat toestelverzoek. De app
verzamelt geen ChatGPT-wachtwoorden en leest geen browsercookies.

De beperkte, intrekbare RIG-sessie wordt versleuteld met Android Keystore.
Provider-, Mollie-, Google-server- en Sites-bruggeheimen blijven op de server.
Native `/api/native/`-routes staan apart van bestaande browserroutes en laten
geen financiële beheerwijzigingen toe. Prijs, bestandsbinding, tegoed, reserves,
expliciete bevestiging en echte passkeycontrole blijven servercontroles.

Native passkeys vereisen de exacte openbare APK-certificaatvingerafdruk in
`RIG_NATIVE_ANDROID_SIGNING_SHA256`, zowel bij de private server als bij Sites.
Sites publiceert uitsluitend voor dat pakket/certificaat de relaties
`delegate_permission/common.handle_all_urls` en
`delegate_permission/common.get_login_creds` in `/.well-known/assetlinks.json`.
Gebruik voor Google Play het **Play app signing**-certificaat, niet de uploadkey.
Een expliciete sideload-test gebruikt alleen zijn eigen exacte testcertificaat;
deze associatie moet bij een andere distributiesleutel worden vervangen.

## Grote telefoonbestanden

De systeembestandskiezer verleent toegang tot alleen de geselecteerde bestanden.
Er zijn geen brede foto-, opslag-, camera- of microfoonrechten. Een lange eigen
video wordt lokaal afgespeeld; alleen het gekozen beeld wordt JPEG. De gekozen
bewegingsuitsnede wordt lokaal H.264/AAC MP4, maximaal 30 seconden voor Pro of
15 voor videobewerking, en maximaal 16 MiB per voorbereid bestand. Het ruwe
4K-bronbestand wordt niet geüpload. Uploads bevatten een controlehash.

Close-up en maximaal drie hoeken zijn echte optionele Pro-referenties. De directe 1080p-persoonsvervanging gebruikt één portret en een fragment van
6–15 seconden met het originele geluid, uitsluitend als de server die route
voor het account aanbiedt. Native tekstmaskers en de meervoudige
opschoonworkflow zijn nog niet geïmplementeerd en worden niet aangeboden. Er is geen stille
terugval naar een ander model. De website behoudt zijn eigen mogelijkheden.

## Opdrachten en proefvervolg

Vóór verzending bewaart de app de betaalintentie versleuteld per account. Na
een verloren antwoord, schermvergrendeling of procesherstart controleert hij
precies die opdracht; hij verstuurt niet automatisch een tweede generatie.
Een serverfout meldt de gebruiker niet automatisch af.

Een proefje bewaart vóór bevestiging ook de begrensde volledige selectie en
referenties in de bestaande privéopslag (maximaal 24 uur). Via het resultaat of
Mijn video's opent diezelfde volledige selectie opnieuw bij de beschrijving,
met een nieuwe prijs en bevestiging. Een verlopen bron geeft een gerichte fout.
Bewaren gebruikt de Android-bestandskiezer; delen geeft alleen tijdelijk leesrecht
op het concrete resultaatbestand. Afmelden wist het lokale concept, maar bewaart
versleutelde onzekere betaalintenties voor herstel door hetzelfde account.

## Google Play-tegoed

De native BillingClient `8.3.0` gebruikt uitsluitend de door RIG goedgekeurde
Google-producten/prijzen en het servergebonden accountkenmerk. RIG controleert
het aankoopbewijs, schrijft atomair één keer tegoed bij en verbruikt het bewijs
op de server. Pending aankopen blijven herstelbaar. De app kent zelf geen tegoed
toe en opent geen Mollie-alternatief. De gewone website behoudt Mollie.

De geselecteerde geïsoleerde betaaltest kan een oude, al terugbetaalde echte
aankoop in de Play-lijst herkennen. Alleen de aangemelde serverstatus mag
hiervoor een negatieve beslissing teruggeven: maximaal vijf records met exact
tokenhash, product, account, beide betaalomgevingen, reden en verificatietijd.
De app vergelijkt die met de SHA-256 van het SDK-aankoopbewijs en negeert alleen
een passende `PURCHASED`-vermelding in de testomgeving. Pending, onbekende of
afwijkende aankopen blijven blokkeren. Na bevestiging wordt de serverstatus
opnieuw opgehaald; ook een nieuwe koopklik controleert die status opnieuw.
Dit schrijft geen tegoed bij en verbruikt of restitueert niets bij Google.
Een nieuwe Google-betaling vereist altijd een afzonderlijke klik en de gewone
server-, prijs- en Google-controles. Hiervoor is de bijbehorende private
serverimplementatie nodig; broncode en lokale tests bewijzen geen telefoonrelease.

Nieuwe Google-aankopen blijven uit totdat Console, producten, prijzen,
servercredentials en echte Play-tests zijn afgerond. Een sideload-APK is geen
werkende Play-winkel. Zie de afzonderlijke release- en betalingsdocumenten.

## Eenmalig testtegoed

Aangemelde testers kunnen via **Account → Testcode gebruiken** of het
tegoedscherm hun ontvangen code expliciet inwisselen. De server bepaalt de
eenmalige gift van €5; de app controleert het ontvangstbewijs en haalt daarna
het actuele RIG-saldo op. Het is geen dagelijkse aanvulling. Video's behouden
hun normale prijs vóór bevestiging. Er wordt geen Google-aankoop of generatie
gestart door een testcode in te wisselen.

De code blijft alleen in het geopende venster en wordt niet lokaal bewaard.
Bij een onzeker antwoord kan de tester dezelfde code zelf opnieuw proberen;
de server schrijft dezelfde gift maximaal één keer bij. Na een bevestigd
ontvangstbewijs herhaalt **Saldo controleren** uitsluitend de saldocontrole.
Afmelden of van account veranderen wist het venster en verwerpt oude antwoorden.

## Accountverzoeken en videomeldingen

De privacyinformatie is bereikbaar vóór aanmelden en vanuit Account. Een
aangemelde gebruiker kan in de app accountverwijdering aanvragen en een eigen
afgeronde video melden. Alleen een echt serverontvangstbewijs bevestigt de
aanvraag. Bij een onzekere ontvangst wordt dezelfde aanvraagcode hergebruikt;
een accountwissel maakt een oud antwoord ongeldig. Deze acties veranderen geen
tegoed en starten geen generatie. De beheerder behandelt verzoeken in de
afzonderlijke, alleen-lezen wachtrij van Financiën. De openbare pagina
`/account/verwijderen` beschrijft ook de gevolgen en wettelijke bewaring.

De bron vereist migratie `0020_account_service_requests.sql` en een bijpassende
backend/Sites-publicatie. Zie `docs/account-service-requests.md`. Een aanvraag
voert zelf geen onomkeerbare verwijdering uit en is geen bewijs van afhandeling.

## Bewijsgrenzen

Unit- en providerfixtures bewijzen geen betaalde Fal-uitvoer of echte Google-
aankoop. Test apart: native emulator, eigen telefoon, echte aanmelding/terugkeer,
passkey, schermvergrendeling, prijs, betaalde generatie en proefvervolg. De
Android-instrumentatietests kunnen de eigen `ik.mp4` lokaal verwerken zonder
netwerk of Fal-kosten. Publicatie en echte opvolging van accountverzoeken en
videomeldingen, reviewer access en Play-formulieren blijven releasepoorten vóór
een publieke winkelrelease. De bestaande `0.2.3`-bundel staat uitsluitend als
concept in de interne Play-track; die upload bewijst geen beschikbare installatie.
