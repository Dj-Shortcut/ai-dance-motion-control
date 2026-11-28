# RIG Motion Studio on the ChatGPT plugin directory

The public package lives in `plugins/rig-public`. Build the upload ZIP from the repository root:

```sh
python3 scripts/package-public-plugin.py
```

The script checks the package, reads the ZIP back and prints its SHA-256 and path in `dist/plugins/`. The ZIP contains the portable manifest, hosted MCP configuration, RIG logo, license and skill. The existing personal plugin in `plugins/rig` has its own Sites registration.

## Connect the draft

Sign in to the [OpenAI plugin submission portal](https://platform.openai.com/plugins) with the publishing organization. Select its verified individual or business identity and a project eligible for public MCP submission. OpenAI currently requires global data residency for that project. Choose the option for a plugin with MCP and upload the ZIP. Complete the domain challenge at the exact location shown in the portal. The MCP endpoint is `https://rig-motion-studio.shortcutcomputerguy.chatgpt.site/mcp`. It uses Sites OAuth. Authorize the demo account, then check the tools reported by the portal scan.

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

Use the portal to resolve automated findings, review the listing, confirm the required attestations and submit it for review. After approval, select **Publish plugin**. Verify the public URL from the portal and search for the exact public name **RIG Motion Studio**. Record the verified listing URL before sharing it with testers.

[OpenAI submission guide](https://developers.openai.com/plugins/deploy/submission) · [Remote MCP review requirements](https://developers.openai.com/plugins/deploy/app-review) · [Plugin guidelines](https://developers.openai.com/plugins/plugin-guidelines)
