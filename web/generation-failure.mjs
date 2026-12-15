// Store one of these reason codes, never the provider's free text, input, URL or prompt.
const message = (nl, en, fr) => Object.freeze({nl, en, fr});
const messages = Object.freeze({
  provider_subject_not_detected: message('De videodienst herkende geen persoon op je referentiefoto.', 'The video service could not detect a person in your reference photo.', 'Le service vidéo n’a détecté personne sur votre photo de référence.'),
  provider_input_unavailable: message('De videodienst kon een invoerbestand niet openen.', 'The video service could not open an input file.', 'Le service vidéo n’a pas pu ouvrir un fichier fourni.'),
  provider_image_unreadable: message('De videodienst kon je foto niet lezen.', 'The video service could not read your photo.', 'Le service vidéo n’a pas pu lire votre photo.'),
  provider_image_too_small: message('De afmetingen van je foto zijn te klein voor deze bewerking.', 'Your photo’s dimensions are too small for this edit.', 'Les dimensions de votre photo sont trop petites pour cette modification.'),
  provider_image_too_large: message('De afmetingen van je foto zijn te groot voor deze bewerking.', 'Your photo’s dimensions are too large for this edit.', 'Les dimensions de votre photo sont trop grandes pour cette modification.'),
  provider_face_not_detected: message('De videodienst kon geen gezicht herkennen voor deze bewerking.', 'The video service could not detect a face for this edit.', 'Le service vidéo n’a pas détecté de visage pour cette modification.'),
  provider_file_too_large: message('Een van de bestanden is te groot voor deze bewerking.', 'One of the files is too large for this edit.', 'Un des fichiers est trop volumineux pour cette modification.'),
  provider_image_format: message('De videodienst ondersteunt het bestandsformaat van deze foto niet.', 'The video service does not support this photo format.', 'Le service vidéo ne prend pas en charge le format de cette photo.'),
  provider_video_format: message('De videodienst ondersteunt het bestandsformaat van deze video niet.', 'The video service does not support this video format.', 'Le service vidéo ne prend pas en charge le format de cette vidéo.'),
  provider_video_too_long: message('Het fragment is te lang voor deze bewerking.', 'The clip is too long for this edit.', 'L’extrait est trop long pour cette modification.'),
  provider_video_too_short: message('Het fragment is te kort voor deze bewerking.', 'The clip is too short for this edit.', 'L’extrait est trop court pour cette modification.'),
  provider_content_policy: message('De videodienst heeft de opdracht geweigerd bij de inhoudscontrole.', 'The video service declined this request during its content safety check.', 'Le service vidéo a refusé cette demande lors du contrôle du contenu.'),
  provider_image_rejected: message('De videodienst wees de foto af. Er zijn geen verdere details beschikbaar.', 'The video service rejected the photo. No further details are available.', 'Le service vidéo a refusé la photo. Aucun autre détail n’est disponible.'),
  provider_video_rejected: message('De videodienst wees het videofragment af. Er zijn geen verdere details beschikbaar.', 'The video service rejected the video clip. No further details are available.', 'Le service vidéo a refusé l’extrait vidéo. Aucun autre détail n’est disponible.'),
  provider_prompt_rejected: message('De videodienst wees de beschrijving af. Er zijn geen verdere details beschikbaar.', 'The video service rejected the prompt. No further details are available.', 'Le service vidéo a refusé la description. Aucun autre détail n’est disponible.'),
  provider_input_rejected: message('De videodienst wees de invoer af. Er zijn geen verdere details beschikbaar.', 'The video service rejected the input. No further details are available.', 'Le service vidéo a refusé les données fournies. Aucun autre détail n’est disponible.'),
  provider_timeout: message('De videodienst heeft de opdracht afgebroken omdat de tijd verstreken was.', 'The video service stopped the request because it timed out.', 'Le service vidéo a interrompu la demande car le délai a expiré.'),
  provider_unavailable: message('De verwerking stopte door een technische storing bij de videodienst.', 'Processing stopped because of a technical issue with the video service.', 'Le traitement a été interrompu par un incident technique du service vidéo.'),
  provider_cancelled: message('De videodienst meldt dat de opdracht werd geannuleerd.', 'The video service reports that the request was cancelled.', 'Le service vidéo indique que la demande a été annulée.'),
  provider_billing_locked: message('De videodienst accepteert momenteel geen opdrachten van RIG.', 'The video service is currently declining requests from RIG.', 'Le service vidéo refuse actuellement les demandes de RIG.'),
  provider_no_media: message('De videodienst heeft geen video kunnen maken.', 'The video service could not produce a video.', 'Le service vidéo n’a pas pu produire de vidéo.'),
  output_duration_mismatch: message('De geleverde video heeft een andere duur dan je bevestigde fragment.', 'The returned video has a different duration from the clip you confirmed.', 'La durée de la vidéo reçue diffère de celle de l’extrait que vous avez confirmé.'),
  output_invalid: message('RIG kon het geleverde videobestand niet afspelen.', 'RIG could not play the returned video file.', 'RIG n’a pas pu lire la vidéo reçue.'),
  provider_failed: message('De video is niet gemaakt. Er is geen verdere foutmelding beschikbaar.', 'The video could not be made. No further error details are available.', 'La vidéo n’a pas pu être créée. Aucun autre détail n’est disponible.'),
  generation_capacity: message('RIG heeft momenteel onvoldoende capaciteit voor dit fragment. Kies een korter fragment of probeer het later opnieuw.', 'RIG currently has too little capacity for this clip. Choose a shorter clip or try again later.', 'RIG ne dispose pas actuellement de la capacité nécessaire pour cet extrait. Choisissez un extrait plus court ou réessayez plus tard.'),
  preparation_failed: message('RIG kon deze opdracht niet naar de videodienst versturen.', 'RIG could not send this request to the video service.', 'RIG n’a pas pu envoyer cette demande au service vidéo.')
});

// The web build embeds only these public translations, never provider diagnostics.
export const publicFailureCodes = Object.freeze(Object.keys(messages));
export const failureMessage = code => typeof code==='string' && Object.hasOwn(messages, code) ? messages[code] : null;
export function isPolledFailure(code) {
  return Boolean(failureMessage(code)) && !['preparation_failed','generation_capacity','provider_billing_locked'].includes(code);
}

// https://fal.ai/docs/documentation/model-apis/errors
const modelErrors = new Map(Object.entries({
  content_policy_violation:'provider_content_policy', image_load_error:'provider_image_unreadable',
  image_too_small:'provider_image_too_small', image_too_large:'provider_image_too_large',
  face_detection_error:'provider_face_not_detected', file_download_error:'provider_input_unavailable',
  file_too_large:'provider_file_too_large', unsupported_image_format:'provider_image_format',
  unsupported_video_format:'provider_video_format', video_duration_too_long:'provider_video_too_long',
  video_duration_too_short:'provider_video_too_short', no_media_generated:'provider_no_media'
}));

// Known queue error types are terminal only on a matching COMPLETED response.
// https://fal.ai/docs/documentation/model-apis/request-errors
export function statusFailureCode(type) {
  if (modelErrors.has(type)) return modelErrors.get(type);
  switch (type) {
    case 'request_timeout': case 'startup_timeout': case 'generation_timeout': return 'provider_timeout';
    case 'client_cancelled': return 'provider_cancelled';
    case 'runner_scheduling_failure': case 'runner_connection_timeout': case 'runner_disconnected':
    case 'runner_connection_refused': case 'runner_connection_error': case 'runner_incomplete_response':
    case 'runner_server_error': case 'internal_error': case 'internal_server_error': case 'downstream_service_error':
    case 'downstream_service_unavailable': return 'provider_unavailable';
    case 'bad_request': return 'provider_input_rejected';
    default: return null;
  }
}

export function validationFailureCode(detail) {
  const known=modelErrors.get(detail.type);
  if (known) return known;
  switch (detail.loc[1]) {
    case 'image_url': case 'image_urls': case 'reference_image_urls': case 'elements': return 'provider_image_rejected';
    case 'video_url': case 'video_urls': return 'provider_video_rejected';
    case 'prompt': return 'provider_prompt_rejected';
    default: return 'provider_input_rejected';
  }
}
