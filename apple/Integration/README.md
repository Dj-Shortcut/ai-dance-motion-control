# Aanmelding controleren zonder echt account

Draai vanuit de hoofdmap op een Mac met Xcode, de Node-versie van de webtests en de bestaande lokale afhankelijkheden in `web/node_modules` deze controle.

```sh
bash apple/Integration/check-signin.sh
```

De proef bouwt een tijdelijk opdrachtregelprogramma met de Swift-code van RIG. De test zit buiten de appdoelen. De webaanmelding en de native sessiecode draaien lokaal met de echte SQL-tabellen in een tijdelijke geheugendatabase. De aanmeldpagina levert het formulier en na toestemming de terugkeerlink. De proef controleert de verwerking via de automatische route en de handmatige route.

Beide keren controleert de proef de eenmalige code met PKCE, de accountreferentie, het tegoed, de laatste opdracht en het afmelden. Een tweede gebruik van de code en een aanvraag met de ingetrokken sessie moeten allebei geweigerd worden.

De browser, de aangemelde identiteit, de accountgegevens en de laatste video zijn nagebootst. De Swift-app en de lokale servercode wisselen gegevens uit via een afgeschermde verbinding tussen twee processen. De proef start geen webserver en opent geen browser. Er worden geen gebruikersgegevens gelezen, geen video's gemaakt en geen aankopen gedaan.

Deze controle bewijst niet dat Apple het domein aan de geïnstalleerde app heeft gekoppeld. Zie ook [de vereiste apprechten](../Signing/README.md).
