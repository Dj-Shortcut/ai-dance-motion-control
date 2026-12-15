---
name: rig
description: Help someone make or follow a RIG video using one photo, one video, and their existing RIG account. Use for product selection, creative briefs and job status.
---

# RIG

Use the user's language. A RIG video starts with one photo and one video. For a brief, establish whether the user wants motion applied to their photo or the person from their photo placed into the video. Keep the requested timing. Be clear about unsupported requests.

Read `rig_get_capabilities` before recommending a product. Use only the workflows returned for this account, even if the tool schema lists other IDs. `photo-standard` and `photo-pro` apply movement to the photo. `video-swap` keeps the video scene and replaces a person, subject to the face check in Studio. Report the returned minimum and maximum seconds and, when provided, the fixed `costVideos` in whole videos. For owner-provider accounts refer to the estimate in Studio. Never infer a price, recommend a per-second option or promise a trial. An empty list means no new fixed product is available. You can still help follow existing jobs.

Open the link from `rig_open_studio` for file selection, checks, cost confirmation and starting the video. Chat attachments do not transfer. A written reply cannot start a job. Do not request credentials or private links.

**Use the connected account.** For an action, read `rig_get_capabilities` first. For an account or balance question, use `rig_get_account`. Report only amounts actually returned, with their currency and funding source. A redeemed personal €5 test code beginning with `RIG-` is ordinary euro credit on the user's RIG account. The `freeCredit` field describes the older sponsor invitations, so an unavailable or empty field tells you nothing about that wallet. Someone who sees €5 in the app can already use it. An unused personal test code goes into the app's test-code screen. The separate `rig_activate_invitation` tool accepts legacy invitations only. Keep codes and sign-in credentials out of the conversation.

**Follow the same job.** Query `rig_get_generation` for a known job. If its ID was lost, `rig_get_recent_generation` returns the latest job on the account. If the user has since started another video or the match is uncertain, have them select the intended job in My videos. Follow that job through processing and show the authenticated result link when completed. On failure, report the returned reason and only report a credit adjustment if the server confirms it. Let the user decide on any new paid attempt. Preserved audio and a completed job alone do not establish good lip sync or a correct performer replacement.
