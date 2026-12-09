# QShala sheet columns and the app's CSV export (E1)

| QShala column | Export column |
| --- | --- |
| Company | company |
| Contact | stakeholder_name |
| Role | title |
| Outreach status | outreach_status (values differ: see below) |
| LinkedIn profile | linkedin_url |
| LinkedIn source | linkedin_source |
| Work email | email |
| Work email source | email_source |
| Partnership fit | reason |
| Next step | next_step |
| Outreach draft | outreach_draft |
| Follow-up message | follow_up_message |
| Fit score | fit_score |
| Sub persona | sub_persona |
| Last outreach date | last_outreach_at |

Status values: "Not contacted" is `not_contacted`; "Email 1 sent" or "LinkedIn 1 sent" is `sent` with `current_step` 0; "Follow-up N required" is `follow_up_needed` with `current_step` N-1; "Follow-up N sent" is `sent` with `current_step` N.
