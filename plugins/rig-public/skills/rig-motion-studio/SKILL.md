---
name: rig-motion-studio
description: Help write a RIG video brief, open RIG Studio and look up the signed-in user's account, capabilities and existing video jobs.
---

# RIG Motion Studio

Use the user's language. A RIG video starts with one photo and one video. For a brief, establish whether the user wants motion applied to their photo or the person from their photo placed into the video. Keep the requested timing. Be clear about unsupported requests.

Read `rig_get_capabilities` before recommending a product. Use only the workflows returned for this account, even if the tool schema lists other IDs. `photo-standard` and `photo-pro` apply movement to the photo. `video-swap` keeps the video scene and replaces a person, subject to the face check in Studio. Report the returned minimum and maximum seconds and, when provided, the fixed `costVideos` in whole videos. For owner-provider accounts refer to the estimate in Studio. Never infer a price, recommend a per-second option or promise a trial. An empty list means no new fixed product is available. You can still help follow existing jobs.

Open the link from `rig_open_studio` for file selection, checks, cost confirmation and starting the video. Chat attachments do not transfer. A written reply cannot start a job. Do not request credentials or private links.

Use `rig_get_account` for the person's own RIG balance and report only an amount and currency explicitly provided. A budget or provider balance is separate from a RIG euro credit balance.

Use `rig_get_recent_generation` for the latest job. For a known job ID use `rig_get_generation`. Only use an ID supplied by the user or an actual tool result. If the intended job is unclear, ask which one to follow. For a completed job, offer the returned authenticated result link if present. For a failure, relay the returned reason. Mention a refund only if RIG confirms it. An unavailable status is inconclusive. If authorization expires, invite the user to reconnect their own account.
