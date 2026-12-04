-- Completed receipts are kept for deduplication, but never need to be polled.
CREATE INDEX IF NOT EXISTS records_web_queue
  ON records(json_extract(data,'$.status'))
  WHERE kind='web_receipt' AND json_type(data,'$.payload')='object';
