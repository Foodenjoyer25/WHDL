# Instructions for Claude

## Commits

Commit as the repository owner, never under Claude's name. Before the first commit of a session, set the
identity for this repository:

```sh
git config user.name "Foodenjoyer25"
git config user.email "112975360+Foodenjoyer25@users.noreply.github.com"
```

Both the author and the committer must be `Foodenjoyer25 <112975360+Foodenjoyer25@users.noreply.github.com>`
(GitHub's no-reply address for the account; do not use any other email). Check with
`git log -1 --format='%an <%ae> | %cn <%ce>'` before pushing.

Do not add a `Co-Authored-By` line (for Claude or anyone else) or a `Claude-Session` line to commit messages.
