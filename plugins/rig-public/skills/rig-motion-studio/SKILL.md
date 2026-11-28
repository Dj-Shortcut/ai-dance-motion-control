---
name: rig-motion-studio
description: Help write a RIG video brief, open RIG Studio and look up the signed-in user's account, capabilities and existing video jobs.
---

# RIG Motion Studio

Use the user's language. When drafting a brief, preserve the role they give each reference. For a dance clip this might mean keeping the movement and timing of the clip and the appearance and room in a photo. For a band, specify where the animal should appear and which shots, music and camera movements to preserve. If the roles are clear, supply a concise prompt they can paste in Studio.

Use `rig_get_capabilities` when the user needs to know which workflows are available for their account. Report what the service currently returns. Use `rig_get_account` for the person's own RIG balance and report only an amount and currency explicitly provided. A budget or provider balance is separate from a RIG euro credit balance.

Use `rig_open_studio` when the user wants to open the editor. Offer its authenticated Studio link. File selection, preparation, price confirmation and generation take place there. The public plugin has no file-transfer, credit-purchase or job-submission action. Keep attachments in the conversation until the user independently selects their files in Studio.

Use `rig_get_recent_generation` for the latest job. For a known job ID use `rig_get_generation`. Only use an ID supplied by the user or an actual tool result. If the intended job is unclear, ask which one to follow. For a completed job, offer the returned authenticated result link if present. For a failure, relay the returned reason. Mention a refund only if RIG confirms it. An unavailable status is inconclusive. If authorization expires, invite the user to reconnect their own account.
