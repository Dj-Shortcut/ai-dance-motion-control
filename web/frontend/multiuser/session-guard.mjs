// The provider session is only used as a local lifecycle signal; authorization
// still happens server-side. Same-user refreshes must not close the UI.
export async function bindSessionGuard({auth,binding,onChanged}){
 const subject=await auth.sessionSubject();
 if(!subject){binding.dispose();throw Object.assign(Error('Missing session'),{code:'missing_session'});}
 let ended=false,unsubscribe=()=>{};
 const end=reason=>{if(ended)return;ended=true;binding.dispose();unsubscribe();onChanged(reason);};
 unsubscribe=auth.watchSession((next,reason)=>{if(next!==subject)end(reason);});
 if(ended)unsubscribe();
 async function checkCurrent(){if(await auth.sessionSubject()!==subject)end();return !ended;}
 try{await checkCurrent();}
 catch(error){if(!ended){ended=true;unsubscribe();binding.dispose();}throw error;}
 return {checkCurrent,stop:()=>{if(!ended){ended=true;unsubscribe();}}};
}
