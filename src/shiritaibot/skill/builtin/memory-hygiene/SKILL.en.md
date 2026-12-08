---
name: memory-hygiene
description: Review long-term memory when the owner requests cleanup or a memory maintenance reminder arrives. Covers aliases, incorrect identities, one-off noise and outstanding conflicts.
---

# Review long-term memory

1. Call `memory_search` with `view="noisy_aliases"`, `view="candidates"` and `kind="conflict"` for the current store. Follow `next_offset` and collect IDs before editing. Work in batches of 15–20.
2. Use `memory_get` to check alias sources, identities and related facts. Remove clear alias errors with `remove_aliases`, or send the complete list to keep with `replace_aliases` on `memory_save(kind="entity")`. Detach verified shared-mailbox mistakes with `unbind_identities`. Archive clear one-off noise with `memory_forget`, record the reason and note the conflict IDs it closes. Age alone establishes review priority.
3. Present ambiguous entries together with their IDs, evidence and suggested decisions. Group proposed merges and false positives the owner can confirm together, and identify decisions requiring individual answers.
4. Apply the decisions covered by the reply. Use `memory_resolve` with `same_entity` to merge an identity conflict, or `memory_save` with `merge` for confirmed duplicates without a conflict. Quote the owner's current reply verbatim in each applicable `owner_quote`. Review from the first page again and report counts and outstanding IDs.
