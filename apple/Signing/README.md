# RIG aanmelden via de systeembrowser

De bestaande lokale build blijft handmatig werken. Deze bestanden staan buiten de Xcode-doelen. Ze kiezen geen team, certificaat, profiel of bundel-ID. Zie ook [de bestaande aanmeldroute](../BACKEND.md#terugkeer-uit-de-browser-op-apple).

## Afzonderlijke profielbuild

Gebruik een apart geconfigureerde, ondertekende RIGStudio-app voor elk platform. Het huidige project heeft een lokale test-ID en gebruikt op de Mac ad-hocondertekening. Die instellingen moeten bij een toekomstige profielbuild expliciet worden vervangen. De profielen moeten Associated Domains toestaan.

1. Gebruik voor de afzonderlijke appbuild vanuit de map `apple` de optie `-xcconfig Signing/RIGDomains.xcconfig`. Deze optie geldt voor de hele bouwopdracht. Pas ze alleen toe op de app. Op macOS blijven de sandbox, uitgaande verbindingen en leestoegang tot zelf gekozen bestanden behouden. De aanmelding blijft handmatig.
2. Vergelijk beide gebouwde apps met een lokale kopie van het geplande Apple-koppelingsbestand. Gebruik de volledige app-ID uit de ingesloten rechten van elke build. Beide platforms mogen dezelfde app-ID gebruiken. De controle verwacht precies de verzameling van die ID’s in `webcredentials.apps`.
3. Controleer afzonderlijk de ondertekening, profielen en de publicatie van het bestand op de juiste host via HTTPS met status 200 zonder omleiding. Gebruik pas daarna in een besloten appbuild `-xcconfig Signing/RIGLogin.xcconfig` in plaats van de eerdere optie. Dit voegt `RIG_APPLE_HTTPS_LOGIN` toe voor iPhone en Mac. De bestaande versiecontrole vereist iOS 17.4 of macOS 14.4. Herhaal de controle met de uiteindelijke apps en test de aanmelding op beide apparaten.

## Offline vergelijken

Voer dit uit op de Mac vanuit `apple/Signing`. Vervang de drie paden door die van de lokale bestanden.

```sh
python3 -B check_association.py \
    --ios-app "/pad/naar/iPhone/RIG Motion Studio.app" \
    --mac-app "/pad/naar/Mac/RIG Motion Studio.app" \
    --aasa "/pad/naar/apple-app-site-association"
```

De controle leest de appmetadata, de ingesloten rechten via de weergavefunctie van `codesign` en het opgegeven JSON-bestand. Ze toont geen ID’s. Ze controleert geen certificaatketen, profielgeldigheid, publicatie of terugkeer uit de browser. De configuratie en controle doen zelf geen netwerkverzoeken.

Voer de lokale tests uit met `python3 -B -m unittest -v test_association.py`. Die gebruiken fictieve gegevens en nagebootste uitvoer van `codesign`.
