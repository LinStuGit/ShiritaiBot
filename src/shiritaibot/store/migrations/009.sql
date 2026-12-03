-- Keyword index over what people said in the chat archive (memory/history.py).
-- rowid is messages.seq; only user and assistant text is indexed, as jieba tokens.
CREATE VIRTUAL TABLE IF NOT EXISTS message_fts USING fts5(tokens);
