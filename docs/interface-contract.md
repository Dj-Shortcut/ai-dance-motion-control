# RIG interfaceafspraken

Deze afspraken gelden ook wanneer er functies bijkomen. Een zichtbare bediening
moet aan de echte verwerking gekoppeld zijn voordat ze gepubliceerd wordt.

## Ontwerpbron en latere correcties

De visuele bron is het oorspronkelijke Claude-artifact **RIG gsm-schetsen**:
[canvas.json](design-reference/claude-mobile/canvas.json), met mobiele
schermen van 390 × 844. De bijbehorende HTML-bestanden zijn referentieschetsen,
geen productiepagina's of bewijs van werkende verwerking. De rustige kaarten,
kleuren en korte taal bepalen het ontwerp, met een bruikbare responsieve
indeling op telefoon en desktop.

Latere expliciete correcties gaan voor op die schets:

- 12 november 2026: **geen voorbeelden of ideeën-tegels**, geen proberen zonder
  account, geen proef van drie seconden, geen voorbeeldprijzen, gesimuleerde
  voortgang, geschatte wachttijd of nepresultaat.
- December 2026, **vaste producten**: één foto + één video, drie vaste
  producten en een saldo in video's. Het proefje, de prijsberekening per
  seconde, de vrije A/B-bronnen, `Meer opties` (close-up/hoeken), de
  opschoonmasker-bediening en het instellingenvenster zijn uit de klantflow
  verwijderd.
- 8 december 2026, opnieuw bevestigd op 12 december: de **twee vaste
  voorbeeldvideo's** (`Op je foto` en `In de video`) staan op Start, onder de
  filters, in Android en op de website. Ze zijn echt door RIG gemaakt. Dit gaat
  voor op "geen voorbeelden" van 12 november.
- 12 december 2026, **filters** (Android interne build 0.2.27/29 en web):
  kant-en-klare clips van één persoon onder de twee tegels op Start. Een filter
  is gewoon een gekozen video: producten, kosten en stappen veranderen niet.
  Bij elke clip staat altijd de maker, met een link naar het origineel: op de
  kaart van het filter en onder de gekozen video. Een clip zonder maker of
  Pexels-link wordt niet getoond. De lijst en clips komen van een eigen
  openbare host zonder accountgegevens; zonder verbinding valt alleen de rij
  weg. Clips met een dier of voorwerp kiezen `In de video`, omdat `Op je foto`
  alleen de beweging overneemt.
  De webapp bewaart alleen de openbare filterkeuze binnen de huidige
  accountsessie. Na herladen controleert ze de clip opnieuw voordat die wordt
  gebruikt; een zelfgekozen video vervangt de filterkeuze en verwijdert de
  makervermelding.

## Vaste producten

De producten staan in `web/fixed-products.mjs`; `app.js` houdt dezelfde
waarden bij (een test bewaakt dat).

| Kwaliteit | Keuze in de app | Kost | Fragment |
| --- | --- | --- | --- |
| `photo-standard` | Op je foto · Standaard | 1 video (250 tegoedcent) | 3–9 s |
| `photo-pro` | Op je foto · Pro | 2 video's (500) | 3–10 s |
| `video-swap` | In de video | 2 video's (500) | 3–10 s |

De app leest de producten van `/api/video-config?referencePair=1` (valt terug
op `?promptEdit=1`). Toon alleen wat de server aanbiedt: zonder `video-swap`
is `In de video` niet te kiezen, met één fotokwaliteit staat de schuif vast.
Een server die alleen oudere kwaliteiten (`standard`, `pro`, `edit-standard`,
`human-recast`, …) aanbiedt, opent geen nieuwe video in de klantflow.
Uitnodigingstesters krijgen de vaste producten niet; hun bestaande status en
video's blijven bereikbaar.

## Vier schermen

| Scherm | Werkelijke bediening |
| --- | --- |
| Start | “Zet je foto in beweging” — “Eén foto + één video = jouw nieuwe video.” Tegels `Kies foto` en `Kies video`, met bijsnijden per bestand. `Maak een typetje` (startfoto) blijft beschikbaar. `Verder` pas als beide bestanden bruikbaar zijn. |
| Kies · stap 2 van 3 | Keuze `Op je foto` / `In de video` (radiogroep), fragmentkeuze met voorbeeld (min. 3 s, max. per product) en, alleen bij `Op je foto`, de schuif Standaard/Pro met “kost 1 video” of “kost 2 video's”. |
| Bevestig · stap 3 van 3 | Miniaturen van foto en fragment, keuze, kwaliteit, lengte, “Kost: 1 video” of “Kost: 2 video's”, privacytoestemming en `Maak mijn video`. Is het saldo te laag, dan wordt de hoofdactie `Koop video's` en opent die het koopvenster. |
| Klaar | Echte opdrachtstatus of afspeelbaar resultaat. `Bewaar video` gebruikt het echte bestand; `Deel` alleen als de browser het bestand kan delen. `Nog eentje` begint een nieuw concept en laat een lopende opdracht niet verdwijnen. |

Eén `data-flow-screen` tegelijk. Teruggaan bewaart bestanden, keuze en
fragment. Een gewijzigde keuze maakt een eerdere bevestiging ongeldig.

## Saldo, koopvenster en prijs

- De header toont het saldo als hele video's: `floor(balanceCents / 250)`,
  “1 video” of “N video's”. Een tik opent het koopvenster.
- Het koopvenster (`creditsDialog`, onderaan op telefoon) toont pakketten als
  “2 video's · € 5,00” (video's = credits / 250), betaalt via de bestaande
  Mollie-route en vermeldt: “Mislukt de video door ons, dan krijg je je video
  terug.”
- In de flow staat nergens een europrijs of prijs per seconde. De server maakt
  nog steeds een vaste quote; `Maak mijn video` bereidt de media voor, haalt
  die quote op en toont “Kost: N video's. Je hebt nog M video's. …”. Pas
  `Start mijn video` (met passkey voor tegoedaccounts) start de betaalde
  opdracht.
- Het eigen fal-account van de eigenaar ziet “Kost: je eigen fal-account” en
  een Fal-raming in USD; geen RIG-saldo of Mollie.

## Aanvraag en fouten

- Foto-producten sturen de vaste bewegingsopdracht, `steadyCamera:false`,
  `faceId:null`, `angleIds:[]`.
- `video-swap` stuurt een lege `prompt` en
  `transferPolicy:'fal-temporary-links-v1'`; de start bevat
  `transferConsent`. Een quote zonder die policy kan niet worden bevestigd.
  De foto wordt eerst lokaal op een herkenbaar, scherp gezicht gecontroleerd.
  Een ontbrekend of wazig gezicht, een lopende controle en een technische fout
  blokkeren de volgende stap. Een gewijzigde foto of uitsnede vraagt een nieuwe
  controle. De webapp gebruikt hiervoor een zelf gehost detectiemodel in een
  browserworker; de foto verlaat de browser niet tijdens deze controle.
  Na een goede controle maakt de app automatisch een close-up. Die gaat bij
  de bestaande, expliciet toegestane upload mee als afzonderlijke `faceId`.
  Foto-producten krijgen geen extra gezichtsbestand.
- `In de video` vraagt een video van minstens 720 × 720 pixels en 23–60
  beelden per seconde (browsercontrole waar mogelijk; de server controleert
  opnieuw). De foto moet 340–3850 px zijn met beeldverhouding 0,4–2,5; anders
  volgt een duidelijke melding om bij te snijden.
- `generation_capacity` (409) en `provider_limit_exceeded` (400): “Deze video
  kan nu niet gemaakt worden. Kies een korter fragment of probeer later
  opnieuw.” `fixed_duration` toont de uitleg van de server.
- Onvoldoende tegoed sluit de quote en opent het koopvenster.

## Behouden onderdelen

Aanmelden, account, `Mijn video's`, betalingen en herstel van open betalingen,
eigenaarsbeheer, startfoto, juridische links, privacy en account verwijderen.
Opdrachten die vóór deze flow zijn gestart (ook `rig-workflow-v2`) kunnen nog
worden gevolgd en afgerond; er komt geen nieuwe opschoonbediening bij.

## Mijn agent

Na aanmelding kunnen klanten en de eigenaar op elk scherm via het chatpictogram
met de ster naar [ChatGPT](https://chatgpt.com/), [Claude](https://claude.ai/),
[Grok](https://grok.com/), [Meta AI](https://www.meta.ai/),
[Gemini](https://gemini.google.com/) en [Microsoft Copilot](https://copilot.microsoft.com/).
De zes diensten zijn herkenbaar aan hun logo. Schermlezers lezen de namen voor.
De laatst gekozen dienst staat na de eerste keuze ook direct op het RIG-scherm.
Een ster zet dat logo vast, ook wanneer iemand tussendoor een andere chat opent.
Dezelfde ster verwijdert de snelknop tot de volgende keuze. Android bewaart
de keuze versleuteld per account op het toestel. Op de website geldt de keuze
alleen voor de huidige pagina en verdwijnt ze bij afmelden of opnieuw laden.
De gebruiker kiest daar zelf een gesprek, project of assistent. Het actieve
browseraccount kan verschillen van het RIG-account. Op een gedeeld toestel
moet je je ook bij de chatdienst zelf afmelden. De geheugeninstellingen van
die dienst blijven gelden.

Android vraagt een verstelbaar venster op de onderste schermhelft aan, of een
zijvenster op brede schermen. RIG schuift de werkruimte met de vaste actie
mee. De browser bepaalt of het zichtbare deel bedienbaar blijft en kan
ook een volledig scherm openen. De website vraagt een apart venster aan en
biedt daarnaast het gekozen logo met een pijl als link naar een nieuw tabblad. Bij terugkeer blijft
de lopende selectie behouden zolang de app of pagina actief blijft.

De knop geeft alleen het vaste webadres door. Er gaan geen bestanden, prompts,
accountgegevens of toegangstokens mee. RIG leest geen gesprekken of herinneringen
en activeert geen connector. Voor een afzonderlijk gekoppelde connector blijven
de eerder verleende rechten gelden. De bestaande stappen voor toestemming,
betaling en het starten van een video blijven in RIG.

Bij een mislukte video kan de gebruiker een [hulpvraag](agent-help.md) bekijken.
Android biedt dit ook bij algemene fouten en de bevestiging. Gebruik alleen
vaste, vertaalde publieke meldingen, nooit onbewerkte servertekst. Alleen een
expliciete keuze kopieert de zichtbare vraag. Ook als de gebruiker tegelijk
ChatGPT opent, moet die de tekst nog zelf plakken en versturen.

Een geldig account kan de intro op Android direct na de servercontrole overslaan.
De website gebruikt de eerste sessiecontrole ook voor het bewaken van de
identiteit. Blijf de sessie controleren na het activeren van de bewaking en
voor het tonen van Studio. Bewaar geen toegangsbewijs in de snelknop.

Controleer bij een release alle zes keuzes met een testaccount op een echte telefoon
en in een desktopbrowser. Open een al bestaand gesprek, ga terug naar RIG en
controleer of foto, fragment en stap nog overeenkomen. Controleer ook een
geblokkeerd venster en een afgemelde sessie. De geautomatiseerde tests
onderscheppen de navigatie vóór de persoonlijke chat.

De bestemmingen staan in `android/app/src/main/res/raw/rig_agents.json`.
Houd de controle op de zes verwachte adressen in beide testsets. Voeg bij
een uitbreiding de bijbehorende Android-tegel en het 144 px-logo toe,
voer `node web/scripts/generate-agent-ui.mjs` en `node web/build-closed-ui.mjs`
uit en controleer het gegenereerde resultaat. De logo’s zijn lokale PNG’s
van [Lobe Icons](https://github.com/lobehub/lobe-icons) 1.107.0
([licentie](agent-icons-LICENSE.txt)). Er wordt geen externe logo-service benaderd.

## Controle voor publicatie

Controleer de echte bediening achter iedere zichtbare keuze: bestanden,
bijsnijden, terug, fragmentkeuze, kwaliteit, saldo, koopvenster, toestemming,
opdrachtstatus en resultaat. Bekijk telefoon en desktop (`npm run preview:ui`
in `web/` geeft een lokale nep-backend op http://localhost:8788). Houd
implementatie, lokale fixtures, publicatie en acceptatie van echte betaalde
uitvoer afzonderlijk bij. Een knop, geslaagde codecontrole of gesimuleerd
resultaat bewijst geen geslaagde Fal-bewerking.
