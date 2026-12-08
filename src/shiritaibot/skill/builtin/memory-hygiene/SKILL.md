---
name: memory-hygiene
description: 主人要求整理长期记忆，或收到记忆维护提醒时，用于清理脏别名、错绑身份、一次性噪音和积压冲突。
---

# 整理长期记忆

1. 在当前记忆库用 `memory_search` 分别查 `view="noisy_aliases"`、`view="candidates"` 和 `kind="conflict"`。按 `next_offset` 续页，先收集编号再修改。一次处理 15–20 项。
2. 用 `memory_get` 查看别名来源、完整身份和相关事实。确认属于路径、邮件头等误收的称呼后，用 `memory_save(kind="entity", entity="e…")` 的 `remove_aliases` 删除，或用 `replace_aliases` 提交完整保留列表。用 `unbind_identities` 解绑明确错配的共享邮箱。对能从证据确认的一次性噪音，用 `memory_forget` 附理由归档，记下联动结案的冲突编号。候选实体的年龄只用于排序。
3. 汇总仍有歧义的项，列出编号、判断依据和建议。将重复实体的合并建议、可一起确认的假冲突和需要分别回答的问题一次发给主人。
4. 按主人确认的范围执行。已有身份冲突可用 `memory_resolve` 的 `same_entity` 直接合并，其余确认的重复实体用 `memory_save` 的 `merge`。一条批量确认可以作为多次 `memory_resolve` 的 `owner_quote`，逐字引用本轮原话。重新从第一页盘点，报告处理数量及仍待决定的编号。
