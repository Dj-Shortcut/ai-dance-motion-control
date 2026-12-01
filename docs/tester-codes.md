# Eenmalige testcodes

De campagne `play-closed-20261125` ondersteunt Ad en twaalf andere testers:
maximaal €65 aan eenmalig RIG-tegoed. Ad's bestaande gift blijft behouden.
Er zijn maximaal twaalf verschillende codeplaatsen. De eigenaar maakt ze
afzonderlijk aan en kan ze over meerdere dagen uitdelen. Een nieuwe dag geeft
geen extra plaatsen of automatische aanvulling.

## Eigenaar

Open **Financiën → Testcodes** op de website. **Maak één code van €5** vraagt
apparaatbevestiging voor precies die uitgifte. De ongebruikte code reserveert
€5 binnen het bestaande campagnebudget. Rechtstreekse giften en codes delen
dat budget; dezelfde euro kan niet tweemaal worden uitgegeven.

Kopieer de code en deel hem privé met één tester. De server bewaart alleen
een SHA-256-afdruk. De volledige code is alleen tijdelijk in het geopende
beheerscherm zichtbaar. Bij verlies kan de eigenaar dezelfde ongebruikte
codeplaats met een nieuwe apparaatbevestiging vervangen. De vorige code
werkt dan niet meer. Een ingewisselde code kan niet worden vervangen.

Na een onbekende uitkomst eerst **Vernieuwen**, daarna zo nodig **Controleer
dezelfde code-uitgifte**. Dit hergebruikt dezelfde aanvraagcode en reserveert
geen tweede bedrag. Een oude herhaling toont een inmiddels vervangen code
nooit opnieuw als actief.

## Tester in Android

Meld je met je eigen account aan in RIG. Open je tegoed of **Account → Testcode
gebruiken**, plak de persoonlijke code en kies **Testtegoed activeren**. Een geldige
code schrijft één keer €5 op het aangemelde RIG-account bij. De app leest
daarna het actuele saldo van de server; hij telt lokaal geen bedrag op.

Eén account kan binnen deze campagne één gift krijgen, ook als het eerder
rechtstreeks tegoed kreeg. De eigenaar, het gedeelde Google-reviewaccount
en geblokkeerde accounts kunnen deze codes niet activeren. De codes hebben
geen korte automatische vervaldatum, zodat gespreid uitdelen mogelijk blijft.

Het tegoed is een gewone RIG-portemonnee. De tester ziet de prijs vóór elke
video en kiest zelf hoe het bedrag wordt besteed. Deze codes voegen geen
dagelijkse aanvulling, maximumaantal videopogingen of aparte fragmentduur toe.
Een proefje en een volledige video hebben ieder hun eigen prijsbevestiging.

## Beveiliging en administratie

128 willekeurige bits per code; de code gaat uitsluitend in een begrensde
POST-body naar de vaste RIG-server. Geen code in URL's, logging, duurzame
clientopslag of beheer-GET's. Uitgiftebewijzen, vervangingen, activeringen en
de bijbehorende tegoedboeking blijven onveranderlijk bewaard. SQL-guards
bewaken de gezamenlijke limiet ook bij gelijktijdige aanvragen.

Een testgift is geen aankoop, Mollie-betaling of verkoopfactuur. Videogebruik
verbruikt het bestaande Fal-budget van de eigenaar volgens de normale
prijs-, tegoed-, apparaat- en kostencontroles. Publicatie van deze functie
maakt zelf geen codes, giften, betalingen of video's aan.

De oude singleton-uitnodiging voor de eerste tester is een afzonderlijke
historische voorziening en wordt hiervoor niet hergebruikt.
