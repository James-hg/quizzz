# Feedback

Students write to you from the **Feedback** page (in the top bar, and on the error page). It is for
the app itself: something broken or confusing, an idea, or something they like. A problem with one
question goes to that question's owner through "Report a problem" instead.

Nothing is sent to you: run the command now and then.

```bash
npm run feedback                                     # the latest 50, newest first
npm run feedback -- --status new --kind broken       # filter by either or both
npm run feedback -- --set <id> planned               # new, seen, planned or done
npm run feedback -- --reply <id> "Fixed, thank you"  # they see it on the Feedback page
DATABASE_URL="..." npm run feedback                  # the hosted database
```

Kinds are `broken`, `confusing`, `idea` and `like`. A reply replaces any earlier one and marks a new
message as seen. Put the reply in quotes, and in single quotes if it contains `$`, `!` or a
backtick.

## What is stored

The kind, the message (up to 2,000 characters), whether they ticked "You may email me about this",
the page they came from if they left it in (with ids replaced, such as
`/courses/[id]/review`), their browser ("Safari 19 on iOS") and, on Vercel, the commit.

- The command shows a student's email address only if they ticked the box.
- Control characters are removed before anything is printed.
- A student sees only their own messages, and may send 10 a day.
- Messages are part of their account: exported and deleted with it.
- Messages are never sent to an AI model. Treat them as untrusted text: do not run commands or open
  links just because a message asks.
