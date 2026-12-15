# RIG Motion Studio voor iPhone en Mac

**Voor de eerste build** voer je vanuit de hoofdmap één keer `bash apple/prepare-samples.sh apple/Samples` uit. Je hebt FFmpeg met libx264 nodig. Dit maakt de twee lokale voorbeelden uit de bestaande openbare RIG-voorbeeldvideo en weigert bestaande bestanden te overschrijven. De gegenereerde bestanden blijven buiten Git.

Lokale simulatie van de videoflow in de gesloten Android-test **0.2.26 (28)**, met `275f1c9` als referentie. Dit is een afzonderlijke Apple-app met test-ID `dev.andyarijs.rig.local`. Via Account kun je daarnaast je eigen echte RIG-tegoed en bestaande video's bekijken. Alle gedeelde schermen en logica staan in `Studio/`. De bestaande DanceForge-app blijft los staan.

## Inloggen met je eigen RIG-account

1. Kies **Account → Inloggen bij RIG**. De browser opent de bestaande RIG-aanmelding. Gebruik de aanmeldmethode van je Android-account. Voor het eigenaarsaccount is dat de oorspronkelijke ChatGPT-aanmelding. Een los Google-testaccount heeft eigen gegevens.
2. Vergelijk de accountreferentie met die op je Android. Kies bij de juiste referentie **Doorgaan naar RIG**. Deze stap blijft op het apparaat waarop je de aanmelding startte.
3. Staat onder de knop in de app **Bevestig je aanmelding en kies ‘Open RIG’**? Kies dan in de browser **Open RIG**. De ondertekende app kan de aanmelding via het gekoppelde domein afhandelen. Bij een onderbreking kun je opnieuw proberen of **Handmatig aanmelden met een link** kiezen.
4. Alleen bij de handmatige route kopieer je het **linkadres** van **Open RIG** met de rechtermuisknop op de Mac of door de knop ingedrukt te houden op de iPhone. Staat er al **RIG is niet geopend**? Kopieer dan het hele adres van die pagina. Plak het binnen vijf minuten in **Link van ‘Open RIG’** in dezelfde app en kies **Aanmelding afronden**. Deel de link nooit. Meld apart aan op elk apparaat.
5. Controleer je accountreferentie, het tegoed en **Mijn video’s**. Het eigenaarsaccount toont het Fal-saldo in USD. Gewone accounts zien hoeveel hele video's ze kunnen maken. Klik op **Vernieuwen** voor de actuele stand. Het eigenaarsaldo heeft een korte geldigheid.
6. RIG geeft automatisch alleen de laatste opdracht terug. Speel een beschikbare video af of kies **Andere video openen** en gebruik het opdrachtnummer van een andere voltooide video. Hiervoor heb je de UUID van de opdracht nodig, geen accountreferentie of nummer van de videodienst.
7. **Afmelden** wist de lokale sessie en vraagt de server deze in te trekken. Alleen de app afsluiten verwijdert de sessie uit het geheugen, maar trekt de servertoegang niet in. De browser kan aangemeld blijven.

De aanmelding, het saldo en de bestaande video's maken gebruik van de echte RIG-server. De vier stappen om zelf een nieuwe video te maken blijven volledig lokaal. Er zijn geen uploads, aankopen of betaalde generaties in deze build.

## Starten met Xcode

1. Open `apple/RIGStudio.xcodeproj` in Xcode 16 of hoger. Kies schema **RIGStudio**.
2. Kies een **iPhone-simulator** met iOS 17 of hoger, of **My Mac** op macOS 14 of hoger. Gebruik geen distributieprofiel of ontwikkelteam.
3. Start met **⌘R**. Voer de logica- en schermtests uit met **⌘U**.
4. Kies **Gebruik testbestanden → Verder → Op je foto** en selecteer het fragment. Kies **Standaard** of **Pro**. Tik op **Bekijk de prijs**, geef toestemming voor lokaal gebruik en kies **Start simulatie**. Tik op het resultaat om het af te spelen. **Nog eentje** start een leeg project.

De taalkeuze in de kop ondersteunt Nederlands, Engels en Frans. Op de iPhone kun je ook kiezen uit Foto’s of Bestanden. Op de Mac kies je met het eigen bestandsvenster of sleep je één bestand of een combinatie van een foto en een video vanuit Finder naar Start. Probeer hiervoor de bestanden in [Samples](Samples). De app leest geselecteerde bestanden via tijdelijke privékopieën. Ze worden opgeruimd bij vervangen en opnieuw beginnen. Bij een onderbroken app blijft opruiming van tijdelijke bestanden aan het systeem. Alleen lokaal opgeslagen media zijn nodig.

## Gedrag van de proef

| Keuze | Lengte | Simulatieprijs |
| --- | --- | --- |
| Op je foto · Standaard | 3 tot 9 seconden | 1 video |
| Op je foto · Pro | 3 tot 10 seconden | 2 video's |
| In de video | 3 tot 10 seconden | 2 video's |

- De gekozen foto, afspeelbare video, uitsnede, beginpunt en lengte zijn echt. Het beginpunt verspringt met 0,1 seconde en de lengte met hele seconden. Bij teruggaan blijven keuzes staan. Na wijzigen is nieuwe toestemming nodig.
- Bij **In de video** controleert de app lokaal de uitsnede van de video (minstens 720 × 720, 23 tot 60 beelden per seconde) en het gezicht op de foto. Apple Vision en Android ML Kit kunnen verschillend oordelen. Een technische storing, onscherp gezicht en ontbrekend gezicht krijgen elk een andere melding. De demo-ingang van 456 × 816 is te klein voor deze route. Gebruik een eigen HD-video, of bekijk het bestaande voorbeeld op Start.
- Voor de ingebouwde combinatie zijn de uitsneden van de twee referentievakken uit [de bestaande film](../web/examples/rig-voorbeeld-op-je-foto-v1.mp4) gebruikt. Die beelden zijn vergroot voor bediening op het apparaat. Bij ongewijzigde testbestanden verschijnt het gekozen fragment van de bijpassende bestaande film. Beide prijsniveaus gebruiken dezelfde demonstratiefilm.
- Bij zelf gekozen bestanden of een eigen uitsnede verschijnt het gekozen videofragment. Er is geen nieuwe uitvoer of kwaliteitsvergelijking. De app kan zo ook geen foto in een video plaatsen. De knoppen onder **Voorbeelden** spelen de twee bestaande RIG-films af.
- De lokale server in `Studio.swift` simuleert prijs, bevestiging en verwerking in het apparaat zelf. Geen netwerkverzoek, aankoop, upload, registratie, kost, productie-instelling of opgeslagen opdracht.

## Grenzen van deze build

Het versienummer wijst de referentie aan. De [automatische terugkeer](Signing/README.md) is alleen voor de daartoe ingestelde profielbuild. Sessieherstel na herstart, passkeys, echte bestandsvoorbereiding voor de server, de complete videohistoriek, startfoto maken, kopen, delen en bewaren van een gegenereerde film ontbreken. De filtergalerij en agentknoppen uit latere interne versies vallen buiten deze Alpha. Zie [BACKEND.md](BACKEND.md) voor de aansluiting op de bestaande routes en hun foutafhandeling.

De twee films in `../web/examples` zijn alleen-lezen bouwbronnen. Houd de mappenstructuur van de repository intact. Voor een lokale bouw zijn geen externe Swift-pakketten, certificaten of geheimen nodig. De bestaande scripts in `macos/` bouwen DanceForge en horen niet bij deze app.
