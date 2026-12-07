// Server-owned issuance only. Returned/released spending and arbitrary positive
// ledger entries never create new financial or resource backing.
export function issuedCreditCentsSQL(userExpression){
 if(typeof userExpression!=='string'||!/^[a-z][a-z0-9_]*\.user_id$/.test(userExpression))throw Error('Invalid credit backing scope');
 const gift=`COALESCE((SELECT 500 FROM rig_production_invitation p JOIN rig_ledger g
  ON g.event_id='promo:rig-first-tester-v1' AND g.user_id=p.redeemed_by AND g.order_id IS NULL AND g.delta=500
  WHERE p.id=1 AND p.redeemed_by=${userExpression} AND p.redeemed_at IS NOT NULL AND p.amount_cents=500
   AND p.source_environment_id='rig-public-test-v1' AND p.source_invitation_id=1
   AND p.source_invalidated_at>0 AND p.source_invalidated_at<=p.created_at),0)`;
 const paid=`COALESCE((SELECT SUM(o.credits) FROM rig_orders o JOIN rig_ledger l
  ON l.event_id='credit:'||o.id AND l.order_id=o.id AND l.user_id=o.user_id AND l.delta=o.credits
  WHERE o.user_id=${userExpression} AND o.state='paid' AND o.payment_id IS NOT NULL AND o.amount_cents>0 AND o.credits>0
   AND NOT EXISTS(SELECT 1 FROM rig_ledger reversed WHERE reversed.event_id='reverse:'||o.id)),0)`;
 const tester=`COALESCE((SELECT SUM(g.amount_cents) FROM rig_tester_credit_grants g JOIN rig_ledger l
  ON l.event_id='promo:tester-credit:'||g.id AND l.user_id=g.user_id AND l.order_id IS NULL AND l.delta=g.amount_cents
  WHERE g.user_id=${userExpression} AND g.campaign='play-closed-20261125' AND g.amount_cents=500
   AND g.slot BETWEEN 1 AND 12 AND g.site_id='appgprj_6aeec13b50448191b88da670dac8aa98'),0)`;
 const review=`COALESCE((SELECT 500 FROM rig_play_review_account a JOIN rig_sites_identities i
  ON i.user_id=a.user_id AND i.subject_hash=a.subject_hash AND i.site_id='appgprj_6aeec13b50448191b88da670dac8aa98'
  JOIN rig_ledger l ON l.event_id='google-play-review:initial-5-eur:v1' AND l.user_id=a.user_id AND l.delta=500 AND l.order_id IS NULL
  WHERE a.id=1 AND a.enabled=1 AND a.user_id=${userExpression} AND a.credential_version>=1
   AND length(a.credential_sha256)=64 AND length(a.subject_hash)=64),0)`;
 const extraTester=`COALESCE((SELECT SUM(g.amount_cents) FROM rig_tester_credit_extra_grants g JOIN rig_ledger l
  ON l.event_id='promo:tester-credit-extra:'||g.id AND l.user_id=g.user_id AND l.order_id IS NULL AND l.delta=g.amount_cents
  WHERE g.user_id=${userExpression} AND g.campaign='play-closed-20261125' AND g.amount_cents=500 AND g.slot=13
   AND g.site_id='appgprj_6aeec13b50448191b88da670dac8aa98' AND (SELECT COUNT(*) FROM rig_tester_credit_grants)=12
   AND NOT EXISTS(SELECT 1 FROM rig_tester_credit_grants original WHERE original.user_id=g.user_id)),0)`;
 const codes=`COALESCE((SELECT SUM(r.amount_cents) FROM rig_tester_credit_code_redemptions r
  JOIN rig_tester_credit_code_issues i ON i.id=r.issue_id AND i.code_id=r.code_id AND i.site_id=r.site_id AND i.campaign=r.campaign AND i.amount_cents=500 AND i.owner_id<>r.user_id
  JOIN rig_ledger l ON l.event_id='promo:tester-code:'||r.code_id AND l.user_id=r.user_id AND l.order_id IS NULL AND l.delta=500
  WHERE r.user_id=${userExpression} AND r.amount_cents=500 AND r.campaign='play-closed-20261125'
   AND r.site_id='appgprj_6aeec13b50448191b88da670dac8aa98'
   AND NOT EXISTS(SELECT 1 FROM rig_tester_credit_code_issues newer WHERE newer.code_id=i.code_id AND newer.version>i.version)),0)`;
 // Migration 0031: owner-chosen amounts, each backed by its own owner proof.
 const ownerCodes=`COALESCE((SELECT SUM(r.amount_cents) FROM rig_owner_credit_code_redemptions r
  JOIN rig_owner_credit_codes c ON c.id=r.code_id AND c.amount_cents=r.amount_cents AND c.owner_id<>r.user_id
  JOIN rig_ledger l ON l.event_id='promo:owner-code:'||r.code_id AND l.user_id=r.user_id AND l.order_id IS NULL AND l.delta=r.amount_cents
  WHERE r.user_id=${userExpression}),0)`;
 // Migration 0028 creates this immutable proof in the same transaction as the
 // Google credit ledger event. An arbitrary balance, pending purchase or TEST
 // receipt cannot create it. Consumption does not remove earned backing.
 const googlePlay=`COALESCE((SELECT SUM(b.credit_cents) FROM rig_google_play_issued_backing b
  JOIN rig_ledger l ON l.event_id='google-play:'||b.token_hash AND l.user_id=b.user_id AND l.delta=b.credit_cents AND l.order_id IS NULL
  WHERE b.user_id=${userExpression} AND NOT EXISTS(SELECT 1 FROM rig_ledger reversed WHERE reversed.event_id='google-play-reversal:'||b.token_hash)),0)`;
 return `(${gift}+${paid}+${tester}+${extraTester}+${codes}+${ownerCodes}+${googlePlay}+${review})`;
}
