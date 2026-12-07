# Workshop prompts: prospecting and outreach

Reference material for the PRD. These are the prompts the QShala team used on 2 Dec 2026 to build the flow as Claude skills. This team runs on Microsoft 365 (Outlook, Calendar, SharePoint), while the PRD targets Google. Use the prompts as the starting text for the files in `/prompts`. The digest recipient list from the original doc is removed.

## Instructions given to participants

- Paste each block into your Claude Project in order. Create two projects, one for corporate and one for schools.
- Claude drafts every piece from your connected Outlook, Calendar and SharePoint, shows you what it found, and waits for your corrections.
- Where a connector is missing or the data is thin, Claude asks you questions and never guesses.
- The SharePoint Excel is the source of truth the scheduled task reads each day.

## 1. ICP doc prompt

Draft our ICP doc. Search my Outlook, Calendar and SharePoint for the last 12 months and list the companies we have done paid work for, using proposals, invoices, signed documents and repeat meetings as evidence.

Show me that list first so I can remove any client we would not want more of. Then draft six sections.

- Who we sell to: the company types, sizes and sectors the clients have in common.
- More like this: the 25 to 50 best clients from the list.
- Why now signals: what was happening at each client when they first got in touch, such as a funding round, fast hiring or an upcoming Founders Day. For schools, peak prospecting is October to March, and the aim is to close by January.
- Who to contact: the job titles of the people who replied and signed off.
- Exclusions: company types that enquired and never bought; schools already running quiz programmes; schools with no reply after several follow ups.
- Fit score: a rule for scoring a new company from 1 to 5.

Next to each line, say where you found the evidence, and label anything you inferred as a guess. Ask me up to 5 questions about the gaps, then save the final version to this Project as ICP doc.

## 2. Research prompt

Create a skill called Corporate lead research or School lead research, depending on the project.

Use the ICP doc in this Project to find leads, and add them to a leads Excel in SharePoint, one row per lead. If this project is for one ICP, find 10 leads for that ICP. If this project covers two ICPs, find 10 leads for ICP 1 and 5 leads for ICP 2, and use the ICP names from the ICP doc. If a leads Excel does not exist, create it from scratch.

For each lead, fill in these columns only:

1. Company
2. Contact
3. Role
4. Outreach status. Start every lead at "Not contacted". After a send, use "Email 1 sent" or "LinkedIn 1 sent". When a follow up should go out, use "Follow-up 1 required", then "Follow-up 1 sent", then the same pattern for 2 and 3.
5. LinkedIn profile, with the source where you found it. Leave the field blank if you cannot find it, and never guess.
6. Work email (public work email), with the source where you found it. Leave the field blank if you cannot find it, and never guess.
7. Partnership fit
8. Next step
9. Outreach draft (Outreach 1 message)
10. Follow-up message
11. Fit score
12. Sub persona: which type of buyer in our ICP this person is, and what that type cares about
13. Last outreach date

Skip any company already in the SharePoint Excel, or that I have already emailed (search Outlook if connected).

## 3. Outreach communications skill

Create a skill called [type of client] outreach email OR LinkedIn message.

First, learn how I write. Search my Outlook Sent items for the last 6 months for first outreach emails to people outside my company that got a reply. Show me the 10 strongest and let me remove any. If you find fewer than 5, ask me to paste some. Save what you learn about my openings, length, tone and how I make the ask inside the skill.

OR

Use this as a first touch option: create a 3 question quiz about the org you are reaching out to, using the quiz question skill, and make that the hook of the email or LinkedIn message. You can also enter your own creative idea for the tone of voice.

AND

Follow up cadence: if there is no reply, draft follow up 1 after 3 days, follow up 2 after 7 days, and follow up 3 after 14 days. Enter what each follow up should cover, or share past follow up examples. For instance, follow up 1 shares social proof or examples of similar clients, follow up 2 shares a new value proposition of the service, and follow up 3 addresses top objections like pricing or effort from the client's side.

The skill works like this:

1. Read the leads Excel in SharePoint and pick every row where Outreach status is "Not contacted", "Follow-up 1 required", "Follow-up 2 required" or "Follow-up 3 required".
2. Draft the relevant communications. Do not send them.
    - If status is Not contacted, draft the initial outreach (Outreach 1 message). If status is Follow-up 1 required, Follow-up 2 required or Follow-up 3 required, draft that follow up into the Follow-up message column.
    - Look at whether we have an email or a LinkedIn profile only. If there is no email, draft a LinkedIn message.

Before you finish the skill, ask Claude to draft 3 to 5 example emails, see the output, give feedback, and tell it to update the skill based on that feedback.

## 4. Scheduled task v1

Every morning at 10 AM run the lead research skill. Use the outreach drafting skill to write a custom initial outreach or the relevant follow up. Check past leads, latest status, and flag what next action to do. Draft only. Never send outreach or follow ups.

- If an outreach has no response for 3 days, draft follow up 1 and update the outreach status to "Follow-up 1 required".
- If an outreach has no response for 7 days, draft follow up 2 and update the outreach status to "Follow-up 2 required".
- If an outreach has no response for 14 days, draft follow up 3 and update the outreach status to "Follow-up 3 required".

Summarize the actions needed (send X initial outreach, Y follow ups) and send that digest as an email to the team.

## Part 2 (work in progress): proposal generation

- Pricing tool: what to price the product at, based on margin percentage
- Example proposals
