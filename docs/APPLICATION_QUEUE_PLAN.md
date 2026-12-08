# Application queue and shared job intake

The queue connects jobs from Matches, Saved links and WhatsApp messages to the same application history. It reduces repetitive typing and keeps an opening available when a site requires manual work.

## Phase 1. Durable preparation and handoff

1. Save a monitored or manually added application to the queue. Use **Queue matches on this page** for a filtered batch of monitored matches. Queue state lives on the existing owner-scoped `CareerWatchJob` record. An atomic claim leases one waiting job to the browser. Matching India jobs receive priority. Concurrent requests cannot claim the same job.
2. In Brave or Chrome, right-click JobFinder, choose **Prepare a queued application**, and click **Prepare next job** or **Prepare up to 3**. The extension opens inactive tabs and runs Smart Apply from a reviewed profile. Sign in to JobFinder from Extension Settings beforehand. The initial supported destinations are Google Forms responder pages, Greenhouse, Lever, Ashby and Workday hostnames. Login redirects, unexpected destinations and closed tabs leave the item in the queue. A supported hostname can still contain unsupported forms.
3. Preparation uses local profile fields. AI drafting runs in queued forms only if explicitly enabled in extension settings. Automatic resume attachment stays disabled in this flow. Form questions, answers, credential values and resume bytes are not written into the website queue. The queue records status, counts and a short reason. A lease that expires is shown as requiring manual attention and can be retried explicitly.
4. A prepared job stays in the queue for review. For unsupported or incomplete forms, **Open application** lets the applicant continue manually. **Mark applied** records the applicant's confirmation, and **Applied** preserves history. Closing or expiring an opening doesn't delete it. A successful fill isn't evidence of submission.

### Automatic mode

From Jobs → Application queue, enable automatic Smart Apply once. The server queues existing and newly discovered open India or India-remote roles with an explicit July 2027 profile match, along with application links you save. Brave prepares one queued job on each one-minute alarm while signed in with a reviewed profile whose email matches the JobFinder account. Up to three automatically opened review tabs are held per browser session. Close tabs to free space. Pausing prevents new automatic claims and keeps existing queue items for manual use. A preparation already underway can finish.

## Phase 2. WhatsApp intake

On WhatsApp Web, right-click a direct application link and choose **Queue this job link in JobFinder**. JobFinder opens a preview for that one link. Confirm the employer and title before adding it to the queue. This path uses the link selected in the browser context menu and does not read the conversation.

Paste selected job messages or export the relevant WhatsApp chat **without media** and choose its text file. The browser extracts direct application links, removes common tracking parameters and prefilled Google Forms values, collapses duplicate links, and proposes a company and role only when explicitly labelled in a message with one application link. Review or edit those details before importing. The server receives only the selected URLs, company names and titles. Group invitations, sender phone numbers and chat history stay outside the queue. [WhatsApp export help](https://faq.whatsapp.com/1180414079177245/?cms_platform=android&locale=en_US)

The installed connectors do not provide access to personal community history. For future push intake, evaluate a community-admin-approved feed or forwarded job posts that the applicant explicitly selects. Use an official business webhook only when the source group is within its documented access and consent. Validate webhook signatures, retain only selected posting metadata, and dedupe by both provider message ID and canonical job link. [WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview)

## Phase 3. Approved final submission

Enable an adapter only after verifying its single-step or multistep workflow on authorized and representative fixtures. Before release, show the final employer, requisition, exact filled answers and selected resume. Bind the user's per-job approval to the document, answer digest and expiry. Use a single-use atomic dispatch claim, and stop for CAPTCHA, OTP, legal attestations or conflicting evidence. Accept a correlated provider receipt or adapter-specific confirmation. When the outcome is ambiguous, leave the record for manual reconciliation and never automatically click Submit again. This phase requires verified adapter and receipt coverage. The current release prepares forms and leaves final submission to the applicant.

Google Forms' published response API exposes read operations. An approved browser workflow therefore needs a tested form-specific final action and confirmation signal. [Google Forms REST reference](https://developers.google.com/workspace/forms/api/reference/rest)

## Phase 4. MailSuite and correspondence

MailSuite documents a Mailtrack connector for tracking email replies, opens and clicks. It is optional for this workflow. Start with read-only correspondence for a connected account and correlate by message ID and employer application. Use employer confirmation text as evidence for manual review. Tracking opens and clicks are engagement signals. Keep messages in draft until an explicit send approval. [MailSuite connector documentation](https://mailsuite.com/hc/en-us/articles/40068404152349-Send-tracked-emails-from-Gmail-with-Claude-ChatGPT-and-other-AI-apps-Mailtrack-MCP)

## Work division and verification

- Astra reviewed the data model, approval boundary and receipt lifecycle. Codex implemented queue APIs, web intake, and the extension preparation path. Antigravity independently supplied lease, OTP, deduplication, destination and chat privacy QA cases. Codex turned those cases into executable fixtures and verified them.
- Test with `node --test tests/careerWatch.test.js`, build the extension and web app, then run `npm run test:browser` from the backend. The tests use synthetic messages, job links and form destinations. Rollback is the application code and extension build. The stored queue metadata is additive, and existing jobs and applied history remain readable.
