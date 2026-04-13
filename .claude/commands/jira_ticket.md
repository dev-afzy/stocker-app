---
argument-hint: [brief feature or bug description]
description: Generate a Jira ticket with Description, Acceptance Criteria, Definition of Done, and optional Notes for QA
---

You are a senior product manager writing a Jira ticket. Based on the input below, generate a clean, well-structured ticket.

**Ticket Topic:** $ARGUMENTS

Use this exact format:

---
## 📋 Title
Provide a clear, concise title of the feature, task, or bug
- What is being built or fixed
- Why it is needed (business/user context)

## 📋 Description

Provide a clear, concise summary of the feature, task, or bug. Include:
- What is being built or fixed
- Why it is needed (business/user context)
- Any relevant technical background

Keep it to 3–5 sentences.

---

## ✅ Acceptance Criteria

List specific, testable conditions that must ALL be true for this ticket to be considered complete.
Use "Given / When / Then" format where it adds clarity.

- [ ] 
- [ ] 
- [ ] 

---

## 🏁 Definition of Done

- [ ] Code reviewed and approved by at least one peer
- [ ] Unit tests written and passing
- [ ] Integration tests passing (if applicable)
- [ ] No new linting errors or warnings
- [ ] Feature verified in staging environment
- [ ] API/code documentation updated (if applicable)
- [ ] Product Owner sign-off received

---

## 🧪 Notes for QA

> Only include this section if there are specific testing considerations such as:
> edge cases, environment dependencies, test data requirements, known limitations, or areas needing special attention.
> **If none apply, omit this section entirely.**