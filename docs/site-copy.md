# Copy written for someone else's business

Studio writes words for websites that belong to other people: the assistant drafting a page, personalization rewriting
a starter for the owner's business, a suggestion the author clicks, a theme's sample text, Welcome's example site. Each
of those words will be read by that business's visitors, who came to find out what it does and whether it's for them.
This is the standard every one of them is written to.

## Who is reading

A visitor to a small business's site: someone choosing an interior designer, comparing WordPress plugins, looking for a
bakery that opens early. They read a heading to learn what the business does, a line under it to learn whether it's
for them, and a button to learn what happens next. A line that would fit any business in the same trade tells them
nothing, however well it reads.

## What a good line does

It says what this business does, for whom or where, using the details the owner gave: a place, a service, a step, a
price, a name, a way of working. Each heading should fit this business and no other.

| The business, as the owner describes it | A line that could be anyone's | A line that is theirs |
|---|---|---|
| An interior designer in Millbrook who builds card models of rooms before building them | Beautiful homes designed around you | We build your kitchen in card before we build it in oak |
| A WordPress plugin company whose plugin adds forms with spam protection | Powerful tools for your website | Contact forms for WordPress that stop spam without a puzzle |
| A bakery on Station Road, open from 6 am | Baked fresh with love every day | Bread from 6 am on Station Road, before your train |
| A physiotherapist who treats runners | Helping you feel your best | Physiotherapy for runners, from the first niggle to race day |

The right-hand lines are plain. Each one works because it carries a fact about the business.

## When the facts are thin

When the owner has said little, write plainly what the business offers ("Interior design for homes in Millbrook"), and
ask for the details that would make it theirs, or leave a labelled placeholder ("[What makes your work different]").
A plain line the owner can improve is better than a polished one that says nothing.

## Words the author supplies

Copy the author pastes or types is the source. It's kept as written, whatever its style: this standard is for words
Studio writes, never a reason to rewrite theirs. The same holds when they ask for a tone ("make it friendlier"): do
what they asked, and keep the facts in.

## A theme's look is not the business

A theme describes its design in words: its type, its spacing, its mood. Those words are about how the site looks.
The copy is about the business, so it comes from the owner's facts, never from the theme's description of itself.

## Where it applies

- The assistant's instructions (`src/agent/orchestrator-prompts.ts`) and personalization (`src/agent/personalize.ts`).
- Suggestions the author can click to ask for a writing change (`src/shared/chatSuggestions.ts`).
- Example copy in the editor itself, such as Welcome's sample site and Site styles' font pairings.
- The judge that decides which recorded runs teach the student models (`src/agent/learning-judge.ts`): a run that
  wrote copy fitting any business, when the request gave it the facts to do better, is a weak result.
- Themes, published from siteorigin/builder-themes: their sample text, component defaults and the guidance they give
  the assistant.

A prompt teaches this the way this page does: by saying what to write and showing an example of it. It never lists
words to avoid, because naming a word to a model draws it toward using it.
