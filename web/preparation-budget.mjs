// Cumulative, production-only resource limits. Each admitted attempt remains
// counted even when validation, transformation, a lease or its response fails.
// Customer lifetime resources grow only with verified issued credit; refunds,
// retries and UTC day changes never replenish that permanent allowance.
// A EUR 5 tester needs room for several refused or failed attempts before the
// first delivered video: the allowance is sized for about thirty price requests.
// The owner pays fal directly and tests a lot; an 'In de video' attempt prepares
// three files, so twenty a day stops after six attempts. Only the owner's own
// daily count is higher: byte and shared ceilings stay the same for everyone.
import {isProductionGenerationContext,productionFundingKind} from './production-generation-context.mjs';
import {issuedCreditCentsSQL} from './credit-backing.mjs';

export const PREPARATION_MAX_BYTES=16*1024*1024;
export const PREPARATION_LIMITS=Object.freeze({userOperations:20,ownerOperations:100,userBytes:128*1024*1024,globalOperations:300,globalBytes:1536*1024*1024});
export const PREPARATION_LIFETIME_ALLOWANCE=Object.freeze({creditCents:500,operations:60,bytes:512*1024*1024});
const USER=/^u-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const reservations=new WeakMap();
const validBytes=n=>Number.isSafeInteger(n)&&n>=1&&n<=PREPARATION_MAX_BYTES;

// An absent length costs the maximum. A smaller declared size cannot buy a
// larger body: the ingress and assets handler also compare it with real bytes.
export function preparationRequestBytes(req){
 const length=req.headers.get('content-length');
 if(length===null)return PREPARATION_MAX_BYTES;
 if(!/^[1-9][0-9]{0,7}$/.test(length)||!validBytes(Number(length)))return null;
 return Number(length);
}

export function consumePreparationReservation(reservation,{db,userId,bytes}={}){
 const state=reservation&&reservations.get(reservation);
 if(!state||state.consumed||state.db!==db||state.userId!==userId||!validBytes(bytes)||bytes>state.bytes)return false;
 state.consumed=true;
 return true;
}

export function createPreparationBudget(db,{productionContext,clock=Date.now}={}){
 if(!db?.prepare||typeof clock!=='function'||!isProductionGenerationContext(productionContext,{db}))throw Error('Preparation budget unavailable');
 const backing=issuedCreditCentsSQL('candidate.user_id');
 return {async reserve({userId,bytes}={}){
  if(!USER.test(userId||'')||!validBytes(bytes))throw Error('Invalid preparation request');
  const now=clock();if(!Number.isSafeInteger(now)||now<0)throw Error('Invalid preparation time');
  const day=new Date(now).toISOString().slice(0,10),owner=productionFundingKind(productionContext,userId)==='owner-provider';
  const wallet=await db.prepare('SELECT COALESCE((SELECT SUM(delta) FROM rig_ledger WHERE user_id=?),0) AS balance,EXISTS(SELECT 1 FROM rig_frozen_accounts WHERE user_id=?) AS frozen').bind(userId,userId).first();
  if(wallet?.frozen===1)return {state:'frozen'};
  if(!owner&&(!Number.isSafeInteger(wallet?.balance)||wallet.balance<=0))return {state:'unfunded'};
  const id=crypto.randomUUID();
  // One SQLite write statement tests BOTH scopes and records the attempt. D1
  // serializes these writes, so concurrent users cannot overrun the global cap.
  const row=await db.prepare(`INSERT INTO rig_preparation_reservations(id,user_id,budget_day,bytes,created_at)
   SELECT ?,?,?,?,? FROM (SELECT ? AS user_id) candidate WHERE EXISTS(SELECT 1 FROM rig_payment_environment WHERE id=1 AND mode='live')
   AND NOT EXISTS(SELECT 1 FROM rig_frozen_accounts WHERE user_id=?)
   AND (?=1 OR COALESCE((SELECT SUM(delta) FROM rig_ledger WHERE user_id=?),0)>0)
   AND (SELECT COUNT(*) FROM rig_preparation_reservations WHERE budget_day=? AND user_id=?)<?
   AND COALESCE((SELECT SUM(bytes) FROM rig_preparation_reservations WHERE budget_day=? AND user_id=?),0)<=?
   AND (SELECT COUNT(*) FROM rig_preparation_reservations WHERE budget_day=?)<?
   AND COALESCE((SELECT SUM(bytes) FROM rig_preparation_reservations WHERE budget_day=?),0)<=?
   AND (?=1 OR ((${backing}) BETWEEN 1 AND 100000000
    AND (SELECT COUNT(*) FROM rig_preparation_reservations WHERE user_id=candidate.user_id)<CAST((${backing})*${PREPARATION_LIFETIME_ALLOWANCE.operations}/${PREPARATION_LIFETIME_ALLOWANCE.creditCents} AS INTEGER)
    AND COALESCE((SELECT SUM(bytes) FROM rig_preparation_reservations WHERE user_id=candidate.user_id),0)<=CAST((${backing})*${PREPARATION_LIFETIME_ALLOWANCE.bytes}/${PREPARATION_LIFETIME_ALLOWANCE.creditCents} AS INTEGER)-?))
   RETURNING id`).bind(id,userId,day,bytes,now,userId,userId,owner?1:0,userId,day,userId,owner?PREPARATION_LIMITS.ownerOperations:PREPARATION_LIMITS.userOperations,day,userId,PREPARATION_LIMITS.userBytes-bytes,day,PREPARATION_LIMITS.globalOperations,day,PREPARATION_LIMITS.globalBytes-bytes,owner?1:0,bytes).first();
  if(row?.id!==id){
   // Read-only: tell a customer whose permanent allowance is used up apart from
   // one who can simply return tomorrow. A failed read keeps the daily wording.
   let scope='day';
   if(!owner)try{
    const used=await db.prepare(`SELECT (SELECT COUNT(*) FROM rig_preparation_reservations WHERE user_id=candidate.user_id) AS operations,
     COALESCE((SELECT SUM(bytes) FROM rig_preparation_reservations WHERE user_id=candidate.user_id),0) AS bytes,(${backing}) AS backing
     FROM (SELECT ? AS user_id) candidate`).bind(userId).first();
    const {creditCents,operations,bytes:allowance}=PREPARATION_LIFETIME_ALLOWANCE;
    if(Number.isSafeInteger(used?.backing)&&Number.isSafeInteger(used.operations)&&Number.isSafeInteger(used.bytes)&&used.backing>=1&&used.backing<=100000000&&
      (used.operations>=Math.floor(used.backing*operations/creditCents)||used.bytes>Math.floor(used.backing*allowance/creditCents)-bytes))scope='lifetime';
   }catch{}
   return {state:'limited',scope};
  }
  const reservation=Object.freeze({id,bytes,budgetDay:day});
  reservations.set(reservation,{db,userId,bytes,consumed:false});
  return {state:'reserved',reservation};
 }};
}

export function preparationDeniedResponse(state,scope){
 const [status,error]=state==='unfunded'?[402,'Koop eerst RIG-tegoed om bestanden voor te bereiden.']:state==='frozen'?[403,'Je tegoed wordt gecontroleerd.']:state==='limited'?[429,scope==='lifetime'?'De ruimte voor bestandsvoorbereiding bij je tegoed is opgebruikt. Wachten helpt niet: neem contact op via Hulp.':'De daglimiet voor bestandsvoorbereiding is bereikt. Probeer het morgen opnieuw of neem contact op via Hulp.']:[503,'Bestandsvoorbereiding is tijdelijk niet beschikbaar.'];
 return Response.json({error},{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
}
