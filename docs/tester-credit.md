# Eenmalig testtegoed

Deze gesloten test heeft twaalf vaste plaatsen van elk €5 RIG-tegoed: maximaal
€60 uitgegeven tegoed, zonder automatische of dagelijkse aanvulling. De tester
mag zelf kiezen hoeveel video's hij binnen dat tegoed maakt. De gewone prijs,
prijsbevestiging en apparaatbevestiging blijven van toepassing. Fal-verbruik
wordt door de eigenaar betaald; €5 RIG-tegoed is geen overdracht naar een eigen
Fal-account van de tester.

## Als eigenaar gebruiken

1. Laat de tester eerst met zijn eigen account bij RIG aanmelden.
2. Open op de RIG-website **Financiën → Gebruikers** en zoek de juiste naam,
   e-mail (indien gedeeld) of RIG-referentie. Een Play-testadres kan verschillen
   van het account waarmee iemand zich bij RIG aanmeldt.
3. Open **Testtegoed** om het actuele campagnebudget op te halen.
4. Kies bij de juiste gebruiker **Geef €5 testtegoed** en bevestig met je
   eigen beheerderspasskey.
5. Wacht op de gecontroleerde bijschrijving. Dezelfde tester kan deze €5 maar
   eenmaal krijgen. Bij een onzekere netwerkreactie eerst het overzicht vernieuwen.

Het tegoed staat op het eigen account van de tester; de bestaande Android-app
kan dit saldo gebruiken. Deze handeling verstuurt geen e-mail en start geen video.
Een e-mail kan later als melding worden verzonden. Deel het aparte Google-review-
account of diens code nooit met gewone testers.

## Vastlegging en bescherming

Toekenningen zijn onveranderlijk vastgelegd met de exacte goedgekeurde account,
het bedrag, de campagne en één tegoedboeking. Ze gelden als promotietegoed,
niet als betaalde verkoop. Een willekeurige positieve saldo-aanpassing is geen
geldig generatiebudget. Terugbetalingen en een nieuwe dag geven geen nieuw
campagnebudget. De bestaande financiële dekking, daglimiet en privacy blijven gelden.

Nieuwe installaties vereisen migratie `0025_tester_credit_grants.sql` vóór de
beheerfunctie gebruikt wordt. De migratie zelf geeft niemand tegoed. Website,
relay en privéserver moeten samen de route `/api/owner/tester-credits` ondersteunen.

Offline regressies controleren een echte lokale D1-bijschrijving, apparaatbewijs,
prijs, reservering en toestemming voor verwerking. Ze starten geen betaalde Fal-
generatie en bewijzen geen visuele kwaliteit van een gegenereerde video.
