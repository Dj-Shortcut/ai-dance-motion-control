import {clearTrialDraft} from './ui-auth.mjs';

export function finishSignout(browser) {
  const link=browser.document.getElementById('rigSignedOut');
  if (!link) return;
  clearTrialDraft(browser,link.dataset.userId);
  browser.location.replace(link.href);
}

if (typeof window!=='undefined') finishSignout(window);
