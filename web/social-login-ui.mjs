// Render only configured providers. The authorization routes independently check
// availability, the requesting origin and where the customer can return.
const messages={
 nl:{returning:'Al tegoed of video’s? Meld je aan zoals gewoonlijk. Voeg daarna een aanmeldmethode toe via Account → Aanmeldmethoden.',choose:'Aanmeldmethode kiezen',hosted:'Aanmelden',signIn:'Inloggen met',methods:'Aanmeldmethoden',signOut:'Afmelden',checking:'Aanmeldinstellingen controleren…',signedOut:'Meld je aan om RIG te gebruiken.',changed:'Je aanmelding is gewijzigd. Meld je opnieuw aan.',conflict:'Er zijn twee RIG-accounts aangemeld. Meld je af en kies daarna het account waarmee je verder wilt.',signedIn:'Aangemeld bij RIG.',failed:'Aanmelden is momenteel niet beschikbaar. Probeer opnieuw.'},
 en:{returning:'Already have credit or videos? Sign in as usual, then add a method under Account → Sign-in methods.',choose:'Choose a sign-in method',hosted:'Sign in',signIn:'Sign in with',methods:'Sign-in methods',signOut:'Sign out',checking:'Checking sign-in…',signedOut:'Sign in to use RIG.',changed:'Your session changed. Sign in again.',conflict:'Two RIG accounts are signed in. Sign out, then choose the account you want to use.',signedIn:'Signed in to RIG.',failed:'Sign-in is currently unavailable. Try again.'},
 fr:{returning:'Vous avez déjà du crédit ou des vidéos ? Connectez-vous comme d’habitude, puis ajoutez un mode de connexion sous Compte → Modes de connexion.',choose:'Choisir un mode de connexion',hosted:'Se connecter',signIn:'Se connecter avec',methods:'Modes de connexion',signOut:'Se déconnecter',checking:'Vérification de la connexion…',signedOut:'Connectez-vous pour utiliser RIG.',changed:'Votre session a changé. Reconnectez-vous.',conflict:'Deux comptes RIG sont connectés. Déconnectez-vous, puis choisissez le compte à utiliser.',signedIn:'Connexion à RIG réussie.',failed:'La connexion est momentanément indisponible. Réessayez.'}
};
const names={google:'Google',apple:'Apple'};
export function socialLoginCopy(language){
 return Object.hasOwn(messages,language)?messages[language]:messages.nl;
}
export function consentSignIn(back,providers,language,hostedLabel){
 const direct=providers.length>0;
 return {
  href:(direct?'/auth/signin':'/signin-with-chatgpt')+'?return_to='+encodeURIComponent(back),
  label:direct?socialLoginCopy(language).choose:hostedLabel
 };
}
export function renderStudioSocialLogin(html,{providers,language,android=false}){
 const enabled=Object.keys(names).filter(key=>providers.includes(key));
 if(!enabled.length)return html;
 const lang=Object.hasOwn(messages,language)?language:'nl',copy=messages[lang];
 const returnTo=android?'/android/':'/';
 const forms=enabled.map(key=>'<form method="post" target="_top" action="/auth/start/'+key+'"><input type="hidden" name="return_to" value="'+returnTo+'"><button class="auth-login" type="submit">'+copy.signIn+' '+names[key]+'</button></form>').join('');
 return html.replace('<!--rig-direct-signin-->','<div id="rigDirectLogin" class="rig-direct-login" lang="'+lang+'" hidden>'+forms+'<p>'+copy.returning+'</p></div>')
  .replace('<!--rig-signin-methods-->','<a class="rig-account-action" href="/auth/methods" target="_top" lang="'+lang+'">'+copy.methods+'</a>')
  .replace('Aanmeldinstellingen controleren…',copy.checking);
}
