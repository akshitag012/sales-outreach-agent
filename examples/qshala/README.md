# QShala example configuration

QShala was the first team to run this flow (as Claude skills, 2 Dec 2026). This folder keeps their setup as sample data so the product stays generic: nothing here is read by application code.

| File | What it is |
| --- | --- |
| `icp-corporate.json` | ICP 1, corporate clients, in the app's six section format |
| `icp-schools.json` | ICP 2, schools, including the October to March season |
| `voice-hook.json` | Voice option B: the 3 question quiz hook |
| `sequence.json` | The 3 step follow up strategy used in the workshop (3, 7 and 14 days) |
| `sheet-columns.csv` | The columns of QShala's leads sheet |
| `column-mapping.md` | How each sheet column maps to the app's CSV export (E1) |

Every ICP line is labelled `guess` or `answer` because these are workshop notes, not evidence from QShala's inbox. QShala runs Microsoft 365, so it cannot use version 1 until an Outlook connector exists.
