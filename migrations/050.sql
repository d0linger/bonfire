CREATE INDEX sessions_expiry ON sessions(expires);
CREATE INDEX journal_history_event_page ON journal_history(event,id);
