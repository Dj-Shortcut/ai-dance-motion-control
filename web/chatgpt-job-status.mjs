// Public ChatGPT tools read the last saved job state. The normal Studio status
// endpoint can poll the provider, settle credit or advance a workflow.
export const CHATGPT_JOB_STATUS = '/api/chatgpt/job-status';
const idPattern = /^[A-Za-z0-9_-]{1,100}$/;
const states = new Set(['submitting', 'queued', 'processing', 'unknown', 'needs_review', 'completed', 'failed']);
export const jobFailureMessages = Object.freeze({
  provider_input_unavailable: 'De videodienst kon het invoerbestand niet openen.',
  provider_subject_not_detected: 'De videodienst herkende geen persoon op de referentiefoto.',
  provider_billing_locked: 'De videodienst kon deze opdracht om een factureringsreden niet uitvoeren.',
});

export function isChatgptJobStatus(path, method) {
  return method === 'GET' && typeof path === 'string' && (path === CHATGPT_JOB_STATUS ||
    path.startsWith(CHATGPT_JOB_STATUS + '/') && idPattern.test(path.slice(CHATGPT_JOB_STATUS.length + 1)));
}

export function publicJobSnapshot(row) {
  if (!row || typeof row.id !== 'string' || !idPattern.test(row.id) || !states.has(row.state)) {
    throw Error('Invalid stored RIG job status');
  }
  const job = {id: row.id, state: row.state};
  if (row.state === 'failed' && Object.hasOwn(jobFailureMessages, row.failureCode)) job.failureCode = row.failureCode;
  if (row.state === 'completed' && row.hasVideo === 1) job.hasVideo = 1;
  return job;
}

export async function readChatgptJobStatus(db, userId, path) {
  const id = path.slice(CHATGPT_JOB_STATUS.length + 1);
  const select = `SELECT id, state, failure_code AS failureCode,
                  CASE WHEN result_key IS NOT NULL AND result_key <> '' THEN 1 ELSE 0 END AS hasVideo
                  FROM rig_generation_jobs WHERE user_id = ?`;
  const row = id
    ? await db.prepare(select + ' AND id = ?').bind(userId, id).first()
    : await db.prepare(select + ' ORDER BY created_at DESC, rowid DESC LIMIT 1').bind(userId).first();
  return {job: row ? publicJobSnapshot(row) : null};
}
