# Aanmelding, upload en prijsopgave controleren zonder echt account

Draai vanuit de hoofdmap op een Mac met Xcode, de Node-versie van de webtests en de bestaande lokale afhankelijkheden in `web/node_modules` deze controle.

```sh
bash apple/Integration/check-signin.sh
```

De proef bouwt een tijdelijk opdrachtregelprogramma met de Swift-code van RIG. De test zit buiten de appdoelen. De webaanmelding en de native sessiecode draaien lokaal met de echte SQL-tabellen in een tijdelijke geheugendatabase. De aanmeldpagina levert het formulier en na toestemming de terugkeerlink. De proef controleert de verwerking via de automatische route en de handmatige route.

Beide keren controleert de proef de eenmalige code met PKCE, de accountreferentie, het tegoed, de laatste opdracht en het afmelden. Een tweede gebruik van de code en een aanvraag met de ingetrokken sessie moeten allebei geweigerd worden.

Een derde tijdelijke sessie vraagt prijzen op voor **Op je foto · Standaard**, **Op je foto · Pro** en **In de video**. De Apple-client verstuurt zeven kleine testbestanden. Alleen de laatste keuze voegt een aparte gezichtsuitsnede toe. De proef controleert de volgorde, inhoud, SHA-256, het behoud van geluid, de gekozen zes seconden en de instellingen van elk product. De lokale RIG-code controleert de ondertekende verzoeken, verwerkt de bestandsaanvragen en bepaalt de vaste prijzen. De privédienst voor media, de opslag en de interne prijsbevestiging zijn nagebootst. Een verzoek om een video te starten of te betalen breekt de proef af.

De browser, de aangemelde identiteit, de accountgegevens en de laatste video zijn nagebootst. De Swift-app en de lokale servercode wisselen gegevens uit via een afgeschermde verbinding tussen twee processen. De proef start geen webserver en opent geen browser. Er worden geen gebruikersgegevens gelezen, geen video's gemaakt en geen aankopen gedaan.

De controle gebruikt herkenbare reeksen bytes in plaats van echte beelden. De aparte mediatests controleren de lokale verwerking van echte bestanden. De werking van de live mediadienst, actuele eigenaarsprijzen en de domeinkoppeling van de geïnstalleerde app vallen buiten deze proef. Zie ook [de vereiste apprechten](../Signing/README.md).

De laatste proef verwerkt de ingebouwde testbestanden met de echte Swift-encoder. De RIG-mediadienst draait lokaal in Miniflare met tijdelijke opslag en zonder uitgaand verkeer. De controle faalt als de staande foto na voorbereiding geen 456 × 816 pixels meer meet. De video-omzetting van de externe dienst valt buiten deze proef.
