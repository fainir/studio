# AI chat usability audit

SiteOrigin Studio desktop editor, 12 December 2026

The highest-risk moment was **returning to unfinished work**. I wrote a request for a heading, switched chats, selected the shared header and came back. The message still said “Make this heading read ‘Let’s talk’”. The Send button was ready to change the header across pages. The [revised chat][target-choice] stops there and offers both targets.

The same problem appeared in other forms. A copied reply offered Undo on the wrong design. A shortcut could turn a question into two editing requests. “Compare all directions” could start three requests or none. This audit prioritised preserving the author’s intent, showing which design would change and making the number of requests clear before the click.

## Choosing the right action

| I want to…                       | Where to start                                                                                       | What happens                                                                                                                                                                                |
| -------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ask how a site works             | Choose **Ask** beside the message, or **Ask without making changes** in an empty chat.               | The assistant can read and explain. It cannot edit the site in Ask.                                                                                                                         |
| Revise one part                  | Select it on the canvas and check the target beside **Edit**.                                        | The chat tells you whether an edit affects one item, a shared header or every use of a component.                                                                                           |
| Work across pages                | Choose **Whole site**.                                                                               | The assistant can add pages, update navigation, change site styles and work with collections. Content mode, Developer mode and edit access still apply.                                     |
| Give more context                | Type **@**, attach a file, capture the canvas or open **Working notes**.                             | Mentions can point to other pages or chats. Adding context does not widen the edit target. Working notes carry across chats.                                                                |
| Start a new topic                | Choose **New** or type `/new`.                                                                       | You get an empty conversation on the current design. It creates no separate design. Find earlier chats and drafts under the title or with `/chats`.                                         |
| Try a different design           | Choose **Branch** under a reply, or type `/branch Coastal` for a named branch from the latest reply. | You get a separate design and a copy of the conversation through that reply. Branching from the latest reply includes recent manual edits. An earlier reply uses the design as it was then. |
| Return without applying anything | Click the parent name after **From**.                                                                | The parent chat opens. In a project that allows switching designs, its design returns to the canvas. The branch remains available.                                                          |
| Bring back an idea               | Choose **Hand off**.                                                                                 | This adds a mention to the parent’s draft. Describe what to bring over and send when ready. No automatic edit or merge occurs.                                                              |
| Apply a design                   | Open **Compare designs** or `/compare`.                                                              | **Use** can apply all or part to the design on the canvas. **More actions** on a branch offers **Promote** to apply its whole design to the original.                                       |

## Where authors could make an unintended change

### 1. An unsent request could come back with a different target

[Before the fix][wrong-selection], a shortened target label was the only clue that the heading draft would reach a shared header. Now the author can [restore the original target or choose the current one][target-choice]. If the original is gone, the chat cannot restore it. Selecting something else while actively composing still changes the target.

I also saved a draft on a purple variation and switched to a blue one. Both designs had a Home page with the same identifiers. The [design choice][design-choice] names both branches before the first edit. Naming or reopening a blank chat leaves manual saves with the design on the canvas. A draft keeps its Ask or Edit mode and a page-only edit stays narrow. [Draft and restart tests](../tests/e2e/chat-drafts.mjs) cover switching projects, restarting the editor and retaining the chosen model.

### 2. A copied reply offered to undo a different design’s work

A new branch showed [Undo and Undo all on an inherited edit][undo-before]. The original change belonged to the parent’s history. That reply now [links to the original chat][undo-now]. Edits made on the branch still have their own Undo. A marker separates copied history from the start of the branch.

### 3. A question could become two edits

I typed a question in Ask, then chose **Try variations** from the Inspector. [Only the small shuffle button][variations-before] signalled that pressing Enter would send two editing requests. Now the chat [keeps the question for review][variations-now]. **Keep in Ask** preserves it as a question. **Use for edit** accepts the change of mode. The number of requests and a **Cancel** button stay visible until the author sends or cancels the pair. Changing chat, mode or target clears that choice.

### 4. Comparing designs could generate new ones

**Compare designs** opens existing work. **Compare all directions** can create missing branches. The cards now say each new direction edits its own copy of the whole site. In the three-card walkthrough the first comparison offered three requests, then [two after trying one][charges], then [no new requests][compare]. Reopening the completed comparison made no new model call. A saved reply links to [that specific set of variations][return].

In **Choose changes** the destination sentence was [cut off][choose-before] even for a typical chat title. It [now wraps][choose-now], keeping the destination and the unchanged source readable. The [comparison tests](../tests/unit/design-variations-browser.test.ts) also exercise an 80-character name.

## Where authors could get lost

### Finding what the assistant can change

The [old first screen][first-before] invited the author to describe a change without saying where it would apply. The [new first screen][first-now] names the target and explains the alternative. The message box gets focus on opening. Examples fill the message for review. **@ Mention** and **/ Commands** are visible before typing.

The [first version of the Chat guide][guide] introduced comparison. The guide now spells out where **Use** and **Promote** apply changes and stays available after the examples disappear. Its [Editing][guide-editing], [Context][guide-context] and [Chats and branches][guide-branches] tabs cover scope, shared elements, project code, model choice, drafts, separate designs, comparison and returning to the parent. The guide changes with edit access. It also opens with `/guide`.

With the AI panel closed, searching the Command menu for “branch” [found no command][find-before]. It now [selects the chat switcher][find-now]. I opened the guide, switcher, drafts and comparison this way without sending anything. A recognised local command such as [`/branch Coastal`][named-branch] gets **Run** in place of Send, including while another request is running.

### Starting, resuming and organising chats

The small **+** left the effect of starting over unclear. **New** now has a visible label. The [switcher][new-or-branch] explains when to start a new conversation, when to make a copy and why a first reply is needed. Named chats survive even when empty. Three [unsent drafts][drafts] were distinguishable by their wording in a short window.

Repeated branches used to acquire identical names. [Sibling branches][siblings] now have distinct defaults and show the reply they started from. The [busy switcher][branch-list] distinguishes new replies from the design actually on the canvas. Rows stay under the pointer as actions appear. The conversation manager used to [show the same empty count twice][list-before]. It now [shows one count for the branch’s own requests][list-now].

[Hand off][handoff] keeps text already in the destination and adds a mention. If the parent has been deleted, the action names the new chat it will open, including in the comparison view’s accessible label. [Conversation tests](../tests/e2e/conversations.mjs) verify that this leaves an unsent draft.

### Understanding work in progress and recovering

- During a run, [the queue and key hints][pending] show whether Enter will steer this request or queue a follow-up. Authors can find a paused queue from another chat. Checking a previous reply or undoing a change keeps the reader’s place.
- Result cards [name and open changed pages][result]. When an edit did nothing, [Edit and try again][retry] puts the request back for review. **Resend now** identifies the action that actually sends.
- Without a provider, [Write a draft first][no-provider] leaves the author free to compose before setup. The [model picker][model-chooser] distinguishes the model for this chat from the default.
- In a [read-only project][read-only], opening a branch can show its messages while leaving the canvas unchanged. When questions are allowed, Ask stays read-only across an unlock. When requests are unavailable, the panel explains why and keeps history readable.

## Four live prompts

I checked the available OpenAI models and used **GPT-6 Luna** (`gpt-6-luna`), the smaller option already offered by SiteOrigin Studio. The four prompts ran against disposable projects. A single prompt can take several model calls. Timings describe these runs only.

| Task                                                                                      | Observed result                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shorten the selected headline, then select a different section during the run.            | [The original heading changed][luna-heading] in 13 seconds. The second selection stayed intact. Five checks passed.                                                                                |
| Add Services, three service cards, a header link and a contact action.                    | [The page and navigation changed][luna-services] in 18 seconds. The test verified the route, three distinct cards and the contact link. Twelve checks passed.                                      |
| In Ask, find out whether New makes a copy and how to try, compare and return to a design. | [The first answer][luna-before] could not confirm what New did. It used an old control name and suggested restoring a version.                                                                     |
| Repeat that question with updated in-app help.                                            | [The second answer][luna-now] distinguished New from Branch, named Compare designs and the parent link, and explained the consequence of Promote. Both Ask runs left the project at revision zero. |

The [help lookup](../src/agent/builder-help.ts) now has a dedicated chats and branches topic. The assistant reads it on demand. This was one paired observation of a model response. The [regression test](../tests/unit/agent-progressive.test.ts) checks the facts available to the assistant independently of how it phrases its answer.

## Coverage and limits

I used the built Electron app headlessly on macOS with disposable projects, keyboard and pointer input, light and dark appearances, narrow panels and short windows. The screenshots show successive builds. Each “before” view precedes the change it illustrates. The live edit screenshots predate the final result-card labels.

The other requests used scripted adapters or local test servers. I exercised selection and shared edits, accepting and declining a scope change, follow-ups, attachments, screenshots, model routing, read-only access, switching projects, draft recovery, comparison, promotion and Undo. The [principal journey](../tests/e2e/journeys.mjs) also checked the documents, preview, local export and a replay in a fresh session. The [three-direction walkthrough](../tests/e2e/design/branching-studio.mjs) starts from saved proposals and uses scripted edits. This verifies the controls and request counts. The quality of generated design proposals still needs evaluation.

A separate check of the command menu found five failing assertions for collection navigation and Import. The same five failed on unmodified `develop` at `5fdd8a9ea5`. Some optional visual capture scripts also used outdated window or control selectors. For those screenshots I adjusted the capture setup locally. The [AI command tests](../tests/unit/command-menu-ai-browser.test.ts) and the scripted product journeys are separate checks.

The audit did not measure first-time user success, general model reliability, native screen-reader behaviour or inference speed on users’ devices. Three tasks would make a useful uncoached usability study before assigning a score.

1. Predict what **New** will preserve, then find a draft from another chat.
2. Try a different design and return to the first one without applying the branch.
3. Predict which design will change and how many requests will run before using the comparison controls.

[target-choice]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/target-choice.png
[wrong-selection]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/wrong-selection.png
[design-choice]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/design-choice.png
[undo-before]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/undo-before.png
[undo-now]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/undo-now.png
[variations-before]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/variations-before.png
[variations-now]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/variations-now.png
[charges]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/charges.png
[compare]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/compare.png
[return]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/return.png
[choose-before]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/choose-before.png
[choose-now]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/choose-now.png
[first-before]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/first-before.png
[first-now]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/first-now.png
[guide]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/guide.png
[guide-editing]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/guide-editing.png
[guide-context]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/guide-context.png
[guide-branches]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/guide-branches.png
[find-before]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/find-before.png
[find-now]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/find-now.png
[named-branch]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/named-branch.png
[new-or-branch]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/new-or-branch.png
[drafts]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/drafts.png
[siblings]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/siblings.png
[branch-list]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/branch-list.png
[list-before]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/list-before.png
[list-now]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/list-now.png
[handoff]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/handoff.png
[pending]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/pending.png
[result]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/result.png
[retry]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/retry.png
[no-provider]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/no-provider.png
[model-chooser]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/model-chooser.png
[read-only]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/read-only.png
[luna-heading]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/luna-heading.png
[luna-services]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/luna-services.png
[luna-before]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/luna-before.png
[luna-now]: https://pub-423baa1e74ff457f9b976d8f9d801dc4.r2.dev/2026-12-12/ai-usability-bad9910599/luna-now.png
