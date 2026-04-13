/save — Save Response to Notes

When this command is triggered, take the most recent conversation exchange and save it as a clean, human-readable markdown file into the `/notes` folder of the current project.

## What To Do

1. **Identify** the last question the user asked and the response you gave
2. **Summarize** the response into clear, concise plain English — no jargon, no fluff
3. **Extract** key takeaways and any action items from the response
4. **Write** a structured markdown file using the format below
5. **Save** the file to `/notes/` with a short descriptive filename based on the topic (e.g. `flex-query-balance-transactions.md`, `sub-model-allocation.md`)
6. **Confirm** to the user: tell them the filename and a one-line description of what was saved

## Output File Format

```markdown
# [Short Title — What This Is About]

## Question
[The user's original question, quoted exactly or lightly cleaned up]

## Summary
[2–4 sentences max. Plain English. Anyone reading this cold should understand it immediately.]

## Key Takeaways
- [Takeaway 1 — one clear sentence]
- [Takeaway 2 — one clear sentence]
- [Takeaway 3 — one clear sentence]

## Action Items
- [ ] [Specific thing to do, if any]
- [ ] [Another action, if applicable]

---
_Saved from Claude Code session_
```

## Rules

- **Keep it short** — the summary should never be longer than the original response
- **No code blocks** unless a short snippet is absolutely essential to the meaning
- **Plain language only** — write as if explaining to a smart non-technical colleague
- **Skip action items section** if there are none — don't leave it empty
- **Never overwrite** an existing file — append a number if the filename already exists (e.g. `flex-query-2.md`)
- If the `/notes` folder doesn't exist, create it first

---

**Usage example:**
```
/save
/save this as a note
/save the last response
```