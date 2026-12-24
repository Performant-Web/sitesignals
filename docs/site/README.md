# The words of sitesignals.app

The words for the site outlined in [#19](https://github.com/Performant-Web/sitesignals/issues/19). [site/](../../site/README.md) builds the pages from these files. Nothing is live yet. One file per page; the first lines of each are its `title` and `description`.

| Page | File |
|---|---|
| Home | [home.md](home.md) |
| Get started (the install flow) | [get-started.md](get-started.md) |
| Connect your client | [connect.md](connect.md) |
| Security and privacy | [security.md](security.md) |
| FAQ | [faq.md](faq.md) |

**Not here:** Capabilities, which the build makes from the Modules section of the main README and the tools' own fields, and the changelog, which waits for the first GitHub release.

**Before any of this goes live**

- Round two of testing (#15): someone new follows the install flow and it works. Add a screenshot wherever they got stuck.
- The email question: the home page says it is coming. Change that when #14 is settled either way.
- The speed question's API key: remove it from the install flow if #32 removes the key.
- The local command becomes `npx sitesignals` once the package is on npm (#18).
- Pick one home for the install steps. Today they are in the main README and, shortened, here.
