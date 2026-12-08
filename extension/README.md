# JobFinder application assistant

Build: `npm ci` then `npm run build`. Load `dist` as an unpacked Chrome extension.

Click the JobFinder toolbar icon on the application tab to open Smart Apply in the bottom-right corner. Choose **Profile & tools** to import and review your profile or select your default resume. Click **Fill this form** and switch tabs if you like. Each tab keeps its own progress and result. Reopen a dismissed panel with the toolbar icon. **Fill again** rescans the current step, including newly visible inputs. Review the form and click Next or Submit yourself. LinkedIn and OTP/login challenges are manual.

See [Smart Apply setup](../docs/SMART_APPLY.md) for the local persistent-browser runner, answer memory, profile review and limits, and [architecture audit](../docs/SMART_APPLY_PHASE0.md) for tested versus pending ATS coverage.

Do not include your resume, profile, tokens, screenshots or local browser state in a commit.

## AI drafts and answer memory

Smart Apply → AI drafts and submitted answers can use Gemini Flash-Lite, Groq GPT-OSS 20B, or both. Add keys from free-tier projects and enable drafting. The extension first fills known fields, then sends one batch of eligible unresolved professional questions and limited reviewed resume facts. If the selected provider is unavailable and a backup is configured, it tries the backup. AI answers remain drafts until you review the form. Optional fields use the same mapping and drafting workflow as required fields.

Common career preference and project reflection questions use your reviewed profile and work without a provider key. On Windows, install the companion from PowerShell with `./desktop/install-antigravity.ps1 -ExtensionId <ID shown on brave://extensions>`. In **AI drafts and submitted answers**, select **Connect Antigravity Desktop** and accept Brave's native-messaging prompt. This uses the existing signed-in Antigravity CLI for unresolved eligible drafts. Enable **Use configured AI while preparing queued forms** if you want provider calls during background preparation. If no provider can draft a grounded answer, the field stays available for manual review.

When learning is enabled, manually submitting a recognized application saves eligible answers locally, even if you filled the form yourself and submitting opens another page. For a custom application or a multi-step form, click **Remember answers** on the Smart Apply notice before leaving the step. This saves the current answers without submitting. Application-specific answers stay tied to the form URL. Standard questions such as “Introduce yourself” can be reused on other forms with the same question and control. The extension skips sensitive answers and checks that choice values still exist before filling. Use **AI drafts and submitted answers** to turn learning off or clear saved answers.

Reload the unpacked extension from its existing browser listing to keep its storage. Reload open job tabs afterward.

## Company Contacts

Right-click the toolbar icon on the employer’s website and choose **Find company contacts**. Confirm the domain, scan the public sources, and save the selected recruiter, hiring-manager or recruiting-inbox addresses to JobFinder. See [Company Contacts setup](../docs/COMPANY_CONTACT_CAPTURE.md).
