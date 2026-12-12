# Automatische RIG-webupdates na Android-wijzigingen

De eigenaar heeft gevraagd om de RIG-website automatisch bij te werken wanneer
Android verandert. Een GitHub-merge activeert daarvoor een ChatGPT-automatisering.
De automatisering beoordeelt het verschil tussen de native app en de website,
werkt zo nodig de webcode bij, controleert die en publiceert via Sites.

## Doel en trigger

- Repository: `Dj-Shortcut/ai-dance-motion-control`, doelbranch `main`.
- Site: `appgprj_6aeec13b50448191b88da670dac8aa98`.
- Website: `https://rig-motion-studio.shortcutcomputerguy.chatgpt.site`.
- Trigger: een gemergede pull request in deze repository. Controleer de actuele
  PR en gewijzigde bestanden; de gebeurtenis is alleen het startsein.
- Vergelijk de huidige Android-bron met de laatst gepubliceerde release, ook
  als een latere web-PR een eerder geblokkeerde Android-update mogelijk maakt.
  Zonder nieuwe relevante wijziging volgt geen publicatie of melding.
- Een rechtstreekse push zonder PR en een handmatige Play-upload zijn geen
  trigger. Een Android-versienummer in Git bewijst geen upload naar Google Play.

De afzonderlijke landingspagina `rig.leaderbot.live` valt buiten deze koppeling.
Een open of concept-PR wordt niet automatisch als Android-release behandeld.
Het samenvoegen van Android-PR's en het ondertekenen/uploaden van Android-builds
blijven buiten deze opdracht.

## Gepubliceerde versie herkennen

De Site-build voegt `/rig-release.json` toe. Dit bevat alleen openbare
herkomstgegevens: repository, volledige broncommit, status van de werkboom en
de Android-versie en Git-tree. De versie komt uit
`android/app/build.gradle`, niet uit een README of PR-titel.

De broncommit en Android-tree zijn alleen bekend wanneer de build vanuit de
juiste Git-repository draait. Zonder Git zijn ze `null`. Een productie-update
via deze automatisering vereist een volledige broncommit en
`sourceDirty: false`. Een build vanuit gewijzigde, nog niet vastgelegde broncode
mag niet als een gepubliceerde commit worden voorgesteld.

## Werkwijze per gebeurtenis

1. Lees de huidige gemergede PR, `main`, het live releasebestand en eventuele
   lopende gerelateerde PR's/publicaties. Haal een verse checkout op; vertrouw
   niet op een lokale map uit een vorige uitvoering.
2. Controleer dat `main` de reeds gepubliceerde webwijzigingen bevat. Als de
   live broncommit geen ancestor is, onderzoek merge/squash en vergelijk de
   werkelijke wijzigingen. Een nog niet opgenomen web-PR is geen toestemming
   om terug te vallen naar oudere webcode. Meld een concrete blokkade en laat
   de huidige Site staan als dit niet veilig kan worden vastgesteld.
3. Vergelijk `android/` vanaf de live Android-tree met de gekozen broncommit.
   Alleen versie- of Android-specifieke buildwijzigingen vragen doorgaans om
   opnieuw bouwen en versiemetadata. Een gewijzigde klantfunctie vraagt ook
   een beoordeling en, waar van toepassing, implementatie in de webversie.
   Kotlin-code wordt niet automatisch onderdeel van de JavaScript-website.
4. Lees `AGENTS.md` en `docs/interface-contract.md`. Behoud de vier schermen,
   huidige filters, de producten en de bestaande account-, privacy-,
   passkey- en betaalcontroles. Port alleen de relevante wijziging. Verwijder
   geen bestaande webfuncties om pariteit te suggereren.
5. Leg noodzakelijke webaanpassingen vast in een gerichte PR; hergebruik een
   bestaande passende PR. Controleer de actuele head, reviews en vereiste CI.
   Los concrete bevindingen op. Alleen de eigen afgebakende webaanpassing mag
   na geslaagde controles worden geïntegreerd; voeg geen andere open PR's mee.
6. Kies daarna één onveranderlijke broncommit die in `main` zit. Controleer de
   toepasselijke Android- en Web CI en de repository-/beveiligingscontroles.
   Wacht binnen dezelfde uitvoering op lopende controles: de merge-trigger
   levert geen tweede gebeurtenis wanneer CI klaar is. Als de uitvoering die
   controle niet kan afronden, meld de concrete blokkade en claim geen
   toegezegde latere publicatie.
   Een mislukte of ontbrekende vereiste controle mag niet worden omzeild.
   Android-wijzigingen zonder webwijziging activeren de huidige Web CI niet.
   Dat is een verwachte padfilter, geen bewijs van een fout. Controleer in dat
   geval de eerder geslaagde controles voor exact dezelfde `web/`-tree en voer
   de actuele schone webbuild en lokale regressiecontroles uit. Configuratie
   van vereiste controles blijft leidend. Bij interfacewijzigingen volgt ook
   browsercontrole wanneer beschikbaar.
7. Bouw vanuit de schone checkout met:

   ```sh
   cd web
   npm ci --no-audit --no-fund
   npm run build -- --out-dir /absolute/path/to/rig-build --project-id appgprj_6aeec13b50448191b88da670dac8aa98
   ```

   Controleer dat de ingebouwde herkomstgegevens overeenkomen met die commit
   en de echte Android-versie. De build zelf publiceert niets.
8. Gebruik de actuele Sites-skill: lees de Site, open de bestaande bronrepo met
   een vers kortlevend credential en de officiële source helper. Neem de
   geteste build over, behoud manifest, publiek en bestaande servicebindings,
   en gebruik de helper voor commit/push/package. Bewaar geen credentials in
   bestanden, Git, logs of workflowsecrets.
9. Controleer vlak vóór publiceren dat de gekozen `main`-commit en de Site
   niet door een andere uitvoering zijn ingehaald. Gebruik een reeds bewaarde
   versie/deployment voor dezelfde bron. Laat een source-leasefout intact en
   lees opnieuw; force-push of een oudere versie doorpubliceren is verboden.
10. Bewaar en deploy de geteste archive via de native Sites-tools. Volg een
    lopende deployment tot de terminale status en lees `/rig-release.json`
    terug. Pas bij succesvolle publicatie en overeenkomende brongegevens
    geldt de website als bijgewerkt.

Er worden geen betaalde videogeneraties gestart en geen betaalinstellingen,
database-migraties, toegangsrechten of domeinen gewijzigd door deze koppeling.
Geef een korte Nederlandstalige melding bij een geslaagde publicatie of een
concrete blokkade; blijf stil als de website al actueel is. Onderscheid een
ingestelde automatisering, een uitgevoerde controle en een echte publicatie.

## Beginsituatie op 12 december 2026

Site-versie 79 was gepubliceerd uit web-PR #124, terwijl die PR nog openstond.
Android-PR #125 verhoogt alleen de versie naar 0.2.28 (30), na de native
videobedieningswijziging uit #123. Bouw dus niet blind de oudere webcode op
`main`. Concept-PR #121 betreft de afzonderlijke landingspagina en hoort niet
automatisch bij deze publicatie.

Lees bij iedere uitvoering de actuele toestand opnieuw: deze beginsituatie
is historische context, geen blijvende uitzondering of releasegoedkeuring.
