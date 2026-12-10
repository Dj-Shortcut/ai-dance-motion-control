// These model IDs also occur on immutable quotes created before the fixed products.
export const KLING_MOTION_V26_PRO = 'fal-ai/kling-video/v2.6/pro/motion-control';
export const KLING_MOTION_V3_PRO = 'fal-ai/kling-video/v3/pro/motion-control';
const models = ['fal-ai/kling-video/v3/standard/motion-control', KLING_MOTION_V3_PRO, KLING_MOTION_V26_PRO];
const modelList = models.map(model => `'${model}'`).join(',');

// The quote must identify the primary image. Reference-pair quotes can use the
// same model, but carry a list of sources in either order instead.
function imageHash(alias) {
  const input = `${alias}.input_json`;
  return `CASE WHEN json_valid(${input}) THEN CASE
    WHEN json_extract(${input}, '$.refs[0].kind')='image'
     AND json_extract(${input}, '$.refs[0].id')=json_extract(${input}, '$.data.imageId')
    THEN json_extract(${input}, '$.refs[0].sha256') END END`;
}

export function motionSubjectHash(quote) {
  const image = quote.input?.refs?.[0];
  return models.includes(quote.model) && image?.kind === 'image' && image.id === quote.input?.data?.imageId &&
    /^[a-f0-9]{64}$/.test(image.sha256 ?? '') ? image.sha256 : null;
}

// All arguments are internal SQL fragments. The caller binds customer data.
export function subjectRejectionQuery(user, sha, directRejectionProof = '0') {
  return `SELECT 1 FROM rig_generation_jobs rejected
    JOIN rig_generation_quotes original ON original.id=rejected.quote_id AND original.user_id=rejected.user_id
    WHERE rejected.user_id=${user} AND rejected.state='failed' AND rejected.failure_code='provider_subject_not_detected'
      AND ((length(rejected.fal_request_id) BETWEEN 1 AND 100 AND rejected.fal_request_id NOT GLOB '*[^A-Za-z0-9_-]*')
        OR (rejected.fal_request_id IS NULL AND ${directRejectionProof}))
      AND original.model IN (${modelList}) AND ${imageHash('original')}=${sha}`;
}

export function motionSubjectAdmission(directRejectionProof) {
  return `(q.model NOT IN (${modelList}) OR NOT EXISTS(${subjectRejectionQuery('q.user_id', imageHash('q'), directRejectionProof)}))`;
}
