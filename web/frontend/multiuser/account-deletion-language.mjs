// The server receipt proves that the request was recorded. This text never
// promises deletion or a refund; the seller reviews the request separately.
const messages={
 nl:{
  locale:'nl-BE',checkingSession:'Je aanmelding controleren…',signIn:'Meld je aan om een verzoek voor jouw RIG-account in te dienen.',loginError:'Je aanmelding kon niet worden gecontroleerd. Meld je opnieuw aan.',
  changed:'Je aanmelding is gewijzigd. Meld je opnieuw aan.',loading:'Je aanvraag controleren…',empty:'Er is nog geen verwijderverzoek geregistreerd.',sending:'Je verzoek versturen…',registered:'Je verwijderverzoek is geregistreerd.',
  error:'Je aanvraag kon niet worden bevestigd. Controleer de status voordat je opnieuw probeert.',rate:'Je hebt te vaak gecontroleerd. Probeer later opnieuw.',
  heading:'Verzoek ontvangen',reference:'Referentie',date:'Ontvangen',note:'Dit is een ontvangstbevestiging. Je account is nog niet verwijderd; de verkoper behandelt je verzoek.',
 },
 en:{
  locale:'en-GB',checkingSession:'Checking your sign-in…',signIn:'Sign in to submit a request for your RIG account.',loginError:'Your sign-in could not be verified. Sign in again.',
  changed:'Your sign-in has changed. Sign in again.',loading:'Checking your request…',empty:'No account deletion request has been registered yet.',sending:'Sending your request…',registered:'Your deletion request has been recorded.',
  error:'Your request could not be confirmed. Check its status before trying again.',rate:'You have checked too often. Try again later.',
  heading:'Request received',reference:'Reference',date:'Received',acknowledgement:'Your deletion request has been received. An administrator will review and process it. Your account and credit have not yet changed.',note:'This confirms receipt. Your account has not been deleted yet. The seller will handle your request.',
 },
 fr:{
  locale:'fr-BE',checkingSession:'Vérification de votre connexion…',signIn:'Connectez-vous pour soumettre une demande concernant votre compte RIG.',loginError:'Impossible de vérifier votre connexion. Reconnectez-vous.',
  changed:'Votre session a changé. Reconnectez-vous.',loading:'Vérification de votre demande…',empty:'Aucune demande de suppression de compte n’a encore été enregistrée.',sending:'Envoi de votre demande…',registered:'Votre demande de suppression a été enregistrée.',
  error:'Impossible de confirmer votre demande. Vérifiez son statut avant de réessayer.',rate:'Vous avez effectué trop de vérifications. Réessayez plus tard.',
  heading:'Demande reçue',reference:'Référence',date:'Reçue le',acknowledgement:'Votre demande de suppression a été reçue. Un administrateur va l’examiner et la traiter. Votre compte et votre crédit n’ont pas encore changé.',note:'Ceci est un accusé de réception. Votre compte n’a pas encore été supprimé. Le vendeur traitera votre demande.',
 },
};
export function deletionMessages(language){return Object.hasOwn(messages,language)?messages[language]:messages.nl;}
