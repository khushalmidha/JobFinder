# Antigravity company portal and recruiting evidence task

Use the Bengaluru jobs workbook and the existing JobFinder company list. Start with companies marked **Portal mapping pending** on Companies. Prioritise India employers with entry-level software, AI/ML or quant listings. Work in batches of 25 and keep the original workbook company names in the output.

## Antigravity

- Resolve the employer website first. Find a public careers page or employer-linked ATS board. Save the employer URL that proves the board belongs to the company. Resolve aliases only with explicit employer evidence. Report ambiguous names and access errors with their URLs.
- Check public careers pages, employer job postings, campus recruiting pages and public team profiles for recruiting inboxes, named recruiters and hiring managers. Record the address only when published as a professional contact. Record a name without an address as a research lead. Keep role, team, geography and the source URL.
- Return CSV or JSON with company, workbook name, employer domain, career URL, evidence URL, checked date, contact kind, name, title, work email, contact source URL and outcome. Include rows that need review and say which source was tried.
- For compensation, give role, location, date, annual INR fixed-base range and evidence URL. Report CTC and estimates in separate fields.
- Use public pages and published APIs within their access rules. Use zero paid credits. Leave production database, code, mail queue and deployment to Codex.

## Codex

Codex owns identity matching, tests, app changes, live integration and audit. Independently verify the sources and deduplicate mapped employer portals before adding them to monitoring. Send eligible public leads through the existing contact admission flow, respecting suppression and verification. Keep employment and mailbox evidence distinct. Hunter requires its own approved credit budget. No outreach is triggered by this handoff.
