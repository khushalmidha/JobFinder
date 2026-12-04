# Company Contacts extension

The recruiting workflow starts with an employer’s official website. It collects publicly listed recruiting inboxes and named work addresses with explicit recruiter or hiring-manager evidence. Saved contacts appear under **Mails → Unverified** unless separate trusted mailbox evidence already exists.

## Install and use

1. Build the extension with `cd extension`, `npm ci` and `npm run build`. Open `brave://extensions` or `chrome://extensions`, enable Developer mode and load the unpacked `extension/dist` folder.
2. Sign in to JobFinder through extension Settings, using the existing app URL and login.
3. On the employer’s own site, right-click the JobFinder toolbar icon and choose **Find company contacts**. Confirm the suggested domain. On LinkedIn, open the JobFinder popup, choose **Find company contacts** and enter the employer’s official website yourself.
4. Click **Find contacts**. Use **Role** to narrow down the results and open **View source** beside an address to check its evidence.
5. Select the rows and click **Save to JobFinder**. The save button counts selected rows in the current role filter. Review the added, duplicate, pending and excluded counts.

## Design and boundaries

- The toolbar context menu passes a hostname or a public careers/team/contact URL to a dedicated extension tab. URL query strings and fragments are removed. The preview stays open when the user switches jobs. The LinkedIn path starts with an empty employer field. It has no LinkedIn content script, reads no page HTML or session data, and performs no LinkedIn network calls. [LinkedIn extension policy](https://www.linkedin.com/help/linkedin/answer/a1341387/prohibited-software-and-extensions)
- The authenticated `POST /api/professional-discovery/company-capture/scan` route uses the existing public crawler for one domain. It reserves up to 12 requests, uses the shared research stop and budget, honours robots and safe-fetch restrictions, and uses first-party pages and supported employer-linked ATS boards. It stages owner-scoped research leads for review. It makes zero paid provider calls.
- Addresses require direct, published evidence. The batch includes recruiter/HR, hiring manager and recruiting inbox classifications. The bulk surface excludes inferred addresses, personal mail domains, general engineering contacts and generic support, accessibility or fraud-reporting inboxes. An employer can return zero rows.
- The authenticated `POST /api/professional-discovery/company-capture/import` route accepts selected lead IDs. The existing admission path rechecks ownership, fresh evidence, suppression, known invalid outcomes, and domain mail routing. A server can accept SMTP while individual mailbox existence remains unknown. Successful imports are idempotent under the canonical owner/email identity.
- Only the research scan runs on the first click. Saving to Mails requires the second click. No submit, outreach send, LinkedIn account action, or provider billing is part of the flow.

## Coverage and rollout

| Phase | Work | Acceptance |
| --- | --- | --- |
| Company capture | Build the toolbar menu, employer-domain preview and selected bulk save. | Company domain pre-fills from a public workplace site. LinkedIn opens a blank domain screen. The preview shows source and role. Only approved visible rows get saved. |
| Existing research pipeline | Use company mappings and the backend scheduler to expand official-site coverage independently of the extension. | Report mapped and unmapped employers, per-employer dates, and counts for published leads, duplicates and pending checks. Use the existing Companies page and research budget. |
| Supplement sparse sites | For a company with zero published results, continue through the existing reviewed CSV/name research and separately approved Hunter or Apollo flows. | Preserve provider provenance, the credit budget, and the difference between a name, a work address and a mailbox-verification result. |
| Maintain coverage | Compare request cost and new usable addresses per employer. Review stale mappings and sources before running larger batches. | Measure distinct employers scanned, fresh addresses by role, exclusion reasons, and verified results separately. |

## Verification

Run the targeted backend tests with `node --test tests/professionalDiscovery.test.js tests/professionalSheet.test.js tests/contactDiscoveryExpansion.test.js` from `backend`. Build the extension and authorize only the local Chromium fixture before running `node --test tests/companyCaptureChromium.js` from `backend`.
