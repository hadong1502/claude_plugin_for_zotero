# Manual checks: Show Claude's thinking and reading steps (#16)

Run these against Zotero 10.0.x with the built `.scaffold/build/claude-for-zotero.xpi` installed in a test profile, and Claude Code CLI 2.1.333 or later. Story numbers refer to the spec in #16.

**Preparation.** Use a regular item with a PDF attachment that has text. In Settings → Claude, make sure **Show Claude's thinking and steps** is checked (it is on by default). For row 4, have a machine or profile where poppler (`pdftoppm`) is **not** on the PATH.

| # | Step | Expected |
|---|------|----------|
| 1 | In the Claude Pane, pick **Haiku** and ask a question that needs reasoning, e.g. `If the sample size doubled, how would the reported confidence interval change?` | Before the Answer, a **Thinking** section appears above it with a ▾ arrow. Gray, slightly smaller plain text streams in (no Markdown formatting). (Stories 1, 11) |
| 2 | Watch the moment the Answer starts in row 1. | The section collapses to one line with a ▸ arrow, such as `Thought for 4 s`. The Answer has the room. (Stories 3, 5) |
| 3 | Click the collapsed line, then click it again. | It opens to show the full thinking text, then closes. Other turns' sections keep their own state. (Story 4) |
| 4 | Do rows 1–3 in the Inline Card: select text in the PDF, press **Ask Claude**, pick **Haiku**, and ask the same question. | The card shows the same Thinking section above its Answer, collapsing and expanding in the same way. (Story 2) |
| 5 | In the pane, tick **Use full paper** (or ask `use the paper: what is the main result?`), with the PDF readable. | The section is titled **Thinking and steps**. Step lines appear in order between the thinking text: `Reading the paper's text`, and, if Claude looks at pages, `Looking at pages 2–5 of the PDF` or `Reading the PDF`. The collapsed line lists them, e.g. `Thought for 6 s · read the paper's text · looked at PDF pages 2–5`. (Stories 5, 7, 8, 9, 11) |
| 6 | On the machine without poppler, ask with **Use full paper** so Claude tries to look at PDF pages. | A step reads `Couldn't read pages 2–5 of the PDF: PDF tools not available` (or `page N`). The collapsed line ends with `1 read failed`. (Story 10) |
| 7 | Pick **Sonnet** and ask an easy question, e.g. `What year was this published?`, without Use full paper. | No Thinking section at all, if Claude neither thought nor read. (Stories 6, 16) |
| 8 | Uncheck **Show Claude's thinking and steps** in Settings → Claude. Ask the row 1 question in the pane and in a card, then the row 5 question. | No Thinking section anywhere, even when Claude reads the paper. Existing turns' sections are hidden too, from the next update of the view (a new question, or switching items and back). Answers arrive as before. (Stories 14, 15) |
| 9 | With the preference off, check the CLI command line (Process Explorer, or the plugin-process command from the #1 checklist). | There is no `--thinking-display` argument. With the preference back on, `--thinking-display summarized` follows `--model <alias>`. No `--thinking` argument either way. (Stories 15, 16) |
| 10 | Turn the preference back on. Ask the row 1 question with Haiku and press **Stop** while the thinking is still streaming. | The turn shows it was stopped. The Thinking that arrived stays, collapsed to its line, and expands on click. (Story 17) |
| 11 | In the pane, ask a few questions so several turns have Thinking, then press **Clear**. | The Thread and all Thinking sections are gone. Close a card that showed Thinking: reopening a card starts empty. (Story 12) |
| 12 | After row 5, press **Save as note** on that turn, then **Save Thread as note**. In a card, press **Save as note**, **Save as annotation** (or **Add to annotation**) and **Continue in Pane**. | None of the notes, the annotation comment or the continued pane turn contains any thinking text or step lines; only the question and Answer. The continued turn in the pane has no Thinking section. (Story 13) |

## Watch for these (not verifiable statically)

- **Streaming smoothness.** Thinking renders through the same once-per-frame throttle as the Answer. Note any flicker or lag in long thinking runs.
- **Theme.** Check the section in light and dark themes: the text should be gray and readable, failed steps red.
- **Stopped-run time.** For a run stopped before any Answer, the "Thought for N s" time is taken when the view first sees the stop. Switching to another item and back rebuilds the pane view, so this number can grow. Record if it looks wrong.
- **Read steps with the preference off.** Read steps are still recorded with the turn, just not shown. Turning the preference back on shows them on existing turns.
