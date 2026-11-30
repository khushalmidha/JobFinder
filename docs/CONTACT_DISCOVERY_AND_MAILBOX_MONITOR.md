# JobFinder contact discovery and mailbox monitoring

## Discovery design

| Route | Yield | Cost and limitations |
| --- | --- | --- |
| Employer public pages and employer-linked ATS boards | Directly sourced recruiting inboxes, some named contacts and hiring-team roles | No API key. Public work addresses are sparse. Keep the exact source and the role evidence. |
| Apollo People Search + Hunter | Better coverage of people and role titles for employers that publish few contacts | Apollo People Search returns discovery records and can redact surnames. Enrichment and Hunter searches or verification use their provider budgets. |
| Employer and ATS discovery + provider shortlist + manually reviewed identities | Recommended. Public scans cover the full company list. Shortlisted employers and roles consume enrichment budget. | Two separate queues for people research and mailbox evidence. Review company identity before spending credits. |
| Employer events, engineering blogs, startup directories and hiring posts | Useful to resolve a company or a person's role, especially founders and engineering leaders | Employer-published pages go through the crawler scope and robots checks. Directory and hiring-post links are leads for manual confirmation. |

1. In **Companies**, select **Preview outreach targets**. All 201 supplied company names matched existing India entries after case and punctuation normalization. The CSV supplies new priorities for 38 first-tier and 163 second-tier rows. The preview reports inserts, updates and portal-mapping gaps. Apply the changes to enroll the list. Existing mappings and historical scans take precedence. CSV domain guesses and compensation text stay research hints. Independently sourced fixed base still controls qualification.
2. The existing background scanner checks mapped employers and their linked Greenhouse, Lever and Ashby feeds. Prioritize India and uncovered high-priority companies. Use public employer pages to find HR, talent acquisition, technical/campus/university recruiters, engineering leads and SDE/ML/quant hiring managers. Small-company CEO, founder, CTO and relevant VP roles require employer-provided size evidence. Different job tracks share one research queue and retain distinct title evidence. The existing per-domain request budget and recurring schedule remain in effect.
3. In **Mails → Research imports & outreach tracker**, paste CSV with `name,title,company,source_url`. A mapped India employer and exact work-role evidence are required. Manually found LinkedIn profile URLs are accepted as identity references. No LinkedIn requests are made. Preview before saving. Repeated imports deduplicate by normalized name and employer domain. **Find names with Apollo** uses the configured account to look up India recruiters/managers. Discovery results remain name/title research leads. Provider-specific email evidence is separate.
4. For a sourced person, infer at most one candidate when two independently named published addresses support one format and the evidence is consistent. Abbreviated or ambiguous names, contradictory formats, and collisions between distinct people stay as research. The existing pattern review uses an explicitly approved Hunter verification. Guessed and unpublished candidates stay out of send-ready contacts pending a fresh receipt. SMTP host reachability and an ambiguous verifier status are insufficient for mailbox verification.
5. **Download outreach tracker** creates a new XLSX with the supplied workbook's 18 column headers and a Pipeline summary. The report deduplicates owned contacts, includes sends and responses, and blanks blocked addresses or unverified inferred addresses. The supplied local file remains untouched. The export is an audit/working copy. A separate campaign approval controls any sending.

### 10-company public pilot

| Measure | Observed locally |
| --- | ---: |
| Priority-1 employer domains tried | 10 |
| Public HTTP requests | 63 |
| Readable HTML pages | 22 |
| Sourced contact candidates | 1 |
| Name-only or pattern leads | 0 |
| Verification credits used | 0 |

The candidate was found on Intuit's employer domain. Three domains returned no readable HTML within the checked scope. A separate six-domain India cohort (Sarvam AI, smallcase, BlackBuck, Rebel Foods, Capillary, HackerRank) added 38 requests and 13 readable pages, with zero additional candidates in that automated pass. Known addresses from independent manual research were not used to seed either pilot. The public-only pilot measures coverage of this sample. It supplies no defensible forecast of verified contacts across the 201 companies. Next compare public coverage and provider yield on the same subset, count distinct eligible addresses after suppression, and record verification outcomes and credits per valid contact. The previous Hunter result of 26 staged leads across 10 domains used 9 credits, with mailbox evidence pending at the time of the report.

### API keys

- No additional key for employer/ATS discovery or the existing IMAP mailbox adapter.
- **Hunter** is the existing verification provider. Store the key in JobFinder Settings and use the Research budget before approving a check. Hunter Free currently lists 50 shared monthly credits. JobFinder's conservative reservations can exceed what the provider ultimately bills. [Hunter Free plan](https://help.hunter.io/en/articles/11060999-what-s-included-in-hunter-s-free-plan) · [Hunter billing](https://help.hunter.io/en/articles/1911617-how-do-credits-work-in-hunter)
- **Apollo** is optional for names and roles. Apollo documents People Search as zero search credits with eligible account access, including a work-email requirement on Free accounts. Email enrichment is a separate operation. [Apollo People Search](https://docs.apollo.io/reference/people-api-search)
- **ZeroBounce** is a possible second verifier if Hunter is exhausted or an authorized comparison is useful. ZeroBounce advertises 100 monthly validations for eligible business/premium-domain signups. It has distinct valid, invalid, catch-all and unknown statuses. Additional vendors need a tested result mapping and explicit budget. [ZeroBounce eligibility](https://www.zerobounce.net/integrations/claude) · [ZeroBounce status schema](https://www.zerobounce.net/docs/email-validation-api-quickstart/v2-validate-emails)
- **Gmail API OAuth** is a fallback for a mailbox that cannot use the existing credential setup. Metadata can support reply matching. Cryptographic DSN validation also needs raw MIME access. Without OAuth tokens per mailbox the deployed scanner uses the existing read-only IMAP adapter. [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes) · [Gmail RAW format](https://developers.google.com/workspace/gmail/api/reference/rest/v1/Format)

## Operate mailbox monitoring

1. Deploy with the existing Mongo database. New mailbox cursor documents and optional Contact fields are additive. Set `MAILBOX_MONITOR_ENABLED=true` in the Compose environment for recurring scans.
2. In **Mails → Mailbox replies & bounces**, select **Scan connected mailboxes** once. This runs a bounded read-only scan per configured sender and enrolls each sender for background scans when enabled. It starts at the earliest send attributable to that account in JobFinder’s delivery history, then resumes the last completed UID per folder. Background backfill pages can run once a minute and idle accounts are checked every 15 minutes. Each accepted send records its mailbox proof status and requests an early check of that sender account. Checks are coalesced per account during an active send batch, with short follow-ups for delayed responses. Mails shows each recent message as accepted by SMTP, replied, under review, or confirmed bounced as evidence arrives.
3. The worker reads reply headers and fetches bounded raw MIME only for DSNs. An exact recipient, original message ID, sender account and date must match a sent delivery or archived ledger entry. Matchable human replies update contact status and cancel open reminders. Standard auto-replies show separately. Unmatched replies, forwarded mail from a different address, and old sends without tracked message IDs need manual review.
4. The existing cryptographic Google DSN path suppresses confirmed 5.1.1 or 5.1.3 recipient failures and retains the contact/delivery history under **Blocked**. Matched temporary, quota and policy failures stay in **Delivery review**. Other provider DSNs require a trusted adapter. Polling uses read-only folders and persists only cursor and counts, plus status/time and a delivery code on the affected contact. **Send approval is a separate flow.**
5. To stop recurring scans set `MAILBOX_MONITOR_ENABLED=false` and restart the backend. Cursor records remain available for safe restart. No change is required to SMTP sending settings. The migration can be rolled back by disabling the worker and deploying the previous release, preserving existing contacts and suppressions.

## Follow-on work

- Antigravity can independently review batches of 25 unmapped employers, including official portal/ATS identity, India role evidence, active hiring and employer-published recruiter or small-startup team information. Return URLs, timestamps and exact evidence with each row. LinkedIn URLs can be manually reviewed for a small shortlist. Codex validates each artifact before applying a mapping.
- After live access is restored, test one recent known reply, one known permanent bounce and one transient failure from configured mailboxes. Check the state in Mails and record per-account errors first. Then finish the remaining historical pages, using production account access only.
- Final evaluation measures new sourced contacts, fresh verifier-valid contacts, catch-all rate, suppression hits and per-source coverage. Recurring scanner and mailbox polling are independent of campaign creation.
