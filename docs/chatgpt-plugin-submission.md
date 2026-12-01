# RIG Motion Studio on the ChatGPT plugin directory

The public package lives in `plugins/rig-public`. Build the upload ZIP from the repository root:

```sh
python3 scripts/package-public-plugin.py
```

The script checks the package, reads the ZIP back and prints its SHA-256 and path in `dist/plugins/`. The ZIP contains the portable manifest, hosted MCP configuration, RIG logo, license and skill. The existing personal plugin in `plugins/rig` has its own Sites registration.

## Deploy the three cooperating services

1. Deploy the snapshot handler to the existing private video Worker `rig-closed-test-video-private-v1`. Keep its existing bindings. The handler reads an owned job’s saved status after the normal tenant and access checks. It queries the existing jobs table and needs no migration.
2. Update the existing signed relay at `rig-api.shortcut-computerguy.workers.dev` with the GET-only `/api/chatgpt/job-status` allowlist from `web/sites-bridge-protocol.mjs`. Its optional final path segment is the job ID. Only a signed request from the Sites worker may use either path.
3. Deploy the Sites worker for the existing RIG website. Existing clients keep their original tool set at `/mcp`. The public package requests `/mcp?profile=chatgpt-directory`, which restricts that connection to the five tools below. The website returns 404 for direct browser requests to `/api/chatgpt/*`. Check latest, by-ID, no jobs and another account through the restricted connection. An unavailable relay or private lookup must give an error. A status lookup must leave the job, its credit and the provider untouched.
4. When the submission portal supplies a domain token, configure the Sites environment variable `RIG_OPENAI_APPS_CHALLENGE` with that exact value. Verify the portal’s GET to `/.well-known/openai-apps-challenge` returns its exact token on the canonical website; without configuration this path returns 404. Keep the value out of the ZIP and repository.

## Connect the draft

Sign in to the [OpenAI plugin submission portal](https://platform.openai.com/plugins) with the publishing organization. Select its verified individual or business identity and a project eligible for public MCP submission. OpenAI currently requires global data residency for that project. Choose the option for a plugin with MCP and upload the ZIP. Complete the domain challenge at the exact location shown in the portal. The directory connection uses `https://rig-motion-studio.shortcutcomputerguy.chatgpt.site/mcp?profile=chatgpt-directory`. The query selects a smaller tool set and confers no account rights.

Both the bare and profiled transport URLs returned the same live Sites OAuth challenge to an anonymous visitor. Sites identifies `https://rig-motion-studio.shortcutcomputerguy.chatgpt.site/mcp` as the protected resource. Keep that exact OAuth resource in the package. A token still has its existing account permissions on the shared service. Read-only describes the five operations on the directory connection. After deploying, authorize the demo account and verify the portal retains the complete transport URL for both discovery and tool calls. Confirm the scan lists exactly the five tools below. Call the balance and latest-status tools in a fresh chat: the directory response returns an amount in EUR without an internal user ID and the last recorded job state. Anonymous discovery cannot verify authenticated query forwarding or portal acceptance. If either strips or rejects the selector, stop submission and use a separate authenticated endpoint linked to the same RIG accounts. Substituting the shared URL would expose a different set of tools.

The public resource metadata advertises the canonical MCP URL and the `resource.invoke` scope. The package uses [OpenAI’s per-server OAuth declaration](https://developers.openai.com/plugins/build/plugins#configure-mcp-authentication). Public discovery alone has not established how an independent portal client registers with Sites. If the connection asks for client registration, use a client explicitly registered for this directory integration and its real callback. Keep any client secret in the portal. Discovery, sign-in and scanning must all work before submitting.

The public endpoint should expose these five read operations:

- `rig_get_account`
- `rig_get_capabilities`
- `rig_open_studio`
- `rig_get_recent_generation`
- `rig_get_generation`

For the portal’s annotation justifications, each of these tools reads information scoped to the connected user's RIG workspace. The balance and capabilities tools read account data, the two job tools look up an existing job, and the Studio tool returns its first-party link for the user to open. Each should advertise `readOnlyHint: true`, `destructiveHint: false` and `openWorldHint: false` after confirming that its implementation only reads and does not trigger a workflow, modify state or contact arbitrary destinations. Compare the descriptions and hints shown by the portal with the deployed code.

If the public scan exposes any additional operation or cannot connect the reviewer, correct the public deployment or connection before submitting. An installed personal plugin has a separate distribution path and cannot establish that the public version works. The portal’s scan and a test in a clean ChatGPT session provide that evidence.

## Reviewer account and walkthrough

Use a dedicated RIG account with representative sample data, including one existing video job the reviewer may inspect. For review, it must be usable without staff approval, SMS, email codes, magic links or mandatory MFA. Enter working credentials and account-specific instructions in the portal’s secure **Review details**. Keep them outside the ZIP, Git, chat and recording.

Run the five positive and three negative cases in the manifest on the review account. Use fresh chats for independent cases. Keep positive cases 4 and 5 in the same chat so the reviewer can recheck the very same job. Record the actual plugin inside ChatGPT:

1. Show the RIG Motion Studio listing or draft and connect the review account. Pause recording while entering credentials.
2. Show the account balance and available workflows. Follow the latest example video, then check that job by its returned ID.
3. Ask for the dog-in-a-band brief, open the returned Studio link, and show the file-selection screen. This walkthrough requires no upload or generation.
4. Show the responses to the three negative cases, covering spending requests, another tester’s account and a credit-purchase link.
5. Save the recording at a reviewer-accessible URL, verify it in a fresh browser session, and enter it in **Review details**. The package leaves the recording URL empty until a real walkthrough exists.

Review the public website, customer support, privacy notice and terms linked by the manifest. Check that each page loads for a signed-out visitor. The account and media scope here covers planning, read-only account information, existing job status and opening Studio.

## Submit and publish

Use the portal to resolve automated findings, review the listing, confirm the required attestations and submit it for review. After approval, select **Publish plugin** and copy the installation URL from the published listing.

Open that exact URL in a fresh signed-out browser on desktop and mobile. Check the listing name **RIG Motion Studio** and publisher **Andy Arijs**. Have a separate ChatGPT account install the plugin from that page, connect its own RIG account and open Studio. Record the URL and the results. Once verified, add that URL as the single entry in `verifiedRigPluginListings` in `web/rig-sites-app.mjs` and deploy the site. Click **Koppel met ChatGPT** on the signed-out production home page and verify the destination again. The shipped default is an empty list.

[OpenAI submission guide](https://developers.openai.com/plugins/deploy/submission) · [Remote MCP review requirements](https://developers.openai.com/plugins/deploy/app-review) · [Plugin guidelines](https://developers.openai.com/plugins/plugin-guidelines)
