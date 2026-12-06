# India recruiter contact intelligence

JobFinder connects its company directory, career monitor and recruiting address evidence. A company is actionable when it has a relevant India job and a matching recruiter, hiring manager or recruiting inbox. The directory shows the missing step even for employers without a mapped domain or a contact.

## Research workflow

1. **Map the employer.** Use the existing company identity and career-portal mappings. The Companies directory shows missing employer domains and conflicts. A matching name or an email pattern alone is insufficient to resolve a conflicting domain. The existing India research targets download provides the queue for domain review. Apply reviewed employer mappings through the established company import process.
2. **Monitor jobs and contact sources.** Reuse the career scheduler, request budgets and Stop control. Overdue work and new relevant India postings keep priority. The next slot gives an unscanned India employer a first pass before ordinary rechecks. Official employer pages and linked ATS postings provide the first evidence. A scan records its attempt time, next due time and how many published addresses, inferred addresses and named leads it observed.
3. **Review coverage by company.** Search by name or domain, filter the research status, and open a company's research evidence. The summary shows unique addresses and people without a known address. Within a company, filter HR and recruiting, hiring manager or recruiting inbox. Use the source to confirm role and relevance. The research-priority sort places employers with active, unapplied India jobs that fit the reviewed profile first.
4. **Import selected addresses.** Select fresh addresses from official sources. The existing contact importer rechecks suppression, invalid evidence, ownership, and mail routing as it saves. An address can be sourced without a mailbox verdict. Inferred addresses stay in the separate verification workflow and never become published from a pattern match.
5. **Keep evidence current.** Published evidence is fresh for 30 days, named leads and observed patterns for 90 days, and mailbox proof until its provider receipt expires. The company scan is due again after seven days. An active suppression, opt-out, confirmed invalid record or replied contact excludes that address across duplicates, even when another source still lists it. The research view keeps a fresh personal check separate from trusted mailbox verification.

## Data model and responsibilities

- The rollup reuses companies, career tasks, career jobs, contacts, candidates, public leads, named people and mailbox proof. It doesn't create another contact database. Case-normalized email addresses count once for each unambiguous company identity. The summary shares counts only. The company detail opens for the signed-in owner and returns up to 50 addresses and 50 named leads.
- The outreach tracker remains the export surface. The contact research view supports discovery and review. Live sending remains a separate campaign action.
- Antigravity independently reviewed evidence freshness, ownership, ambiguous company mappings and deduplication. Codex implemented the view and worker changes and checked them with synthetic browser and database fixtures.

## Coverage growth

Measure the percentage of target companies with an unambiguous domain, time since the last completed scan, company coverage by recruiting role, and the proportion of new public addresses that remain usable after opt-outs and hard bounces. Use the missing-domain queue to grow coverage first. For relevant employers still missing a contact, import reviewed public name and title evidence via the existing CSV flow. Apollo discovery and individually approved enrichment can supplement gaps later. Native bulk provider enrichment and automatic mailbox verification are outside this release.
