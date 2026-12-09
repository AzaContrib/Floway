-- Repair upstream model lists that 0083 stored as a JSON string.
--
-- `0083_canonical_protocol_names.sql` rebuilds `config_json.models` with
-- `json_set(config_json, '$.models', (SELECT json_group_array(...) ...))`.
-- SQLite only preserves the JSON subtype when the value is wrapped in `json()`;
-- without it the array is stored as a quoted string. D1's SQLite preserved the
-- subtype, but Node's `node:sqlite` does not, so a database migrated there can
-- carry `"models": "[…]"` and the repository hands the provider a string where
-- it expects an array. The per-model flag rewrite in 0083 then skips those rows
-- because it tests `json_type(..., '$.models') = 'array'`.
--
-- Only string values that parse as a JSON array are unwrapped; a real array is
-- left untouched, so running this on a database where 0083 already behaved is
-- a no-op for the first statement. The second statement is the flag rename
-- 0083 intended, rewritten with the missing `json()` wrapper so the array stays
-- an array. Both are idempotent: already-canonical keys map to themselves.

UPDATE upstreams
SET config_json = json_set(
  config_json,
  '$.models',
  json(json_extract(config_json, '$.models'))
)
WHERE json_type(config_json, '$.models') = 'text'
  AND json_valid(json_extract(config_json, '$.models'))
  AND json_type(json_extract(config_json, '$.models')) = 'array';

UPDATE upstreams
SET config_json = json_set(
  config_json,
  '$.models',
  json((
    SELECT json_group_array(json(
      CASE WHEN json_type(model.value, '$.flagOverrides') = 'object'
        THEN json_set(
          json_remove(model.value, '$.flagOverrides'),
          '$.flagOverrides',
          json((
            SELECT json_group_object(
              CASE flag.key
                WHEN 'messages-web-search-shim' THEN 'anthropic-messages-web-search-shim'
                WHEN 'responses-web-search-shim' THEN 'openai-responses-web-search-shim'
                WHEN 'responses-image-generation-shim' THEN 'openai-responses-image-generation-shim'
                WHEN 'responses-compact-shim' THEN 'openai-responses-compact-shim'
                ELSE flag.key
              END,
              CASE flag.type
                WHEN 'true' THEN json('true')
                WHEN 'false' THEN json('false')
                ELSE json(flag.value)
              END
            )
            FROM json_each(json_extract(model.value, '$.flagOverrides')) AS flag
          ))
        )
        ELSE model.value
      END
    ))
    FROM json_each(json_extract(upstreams.config_json, '$.models')) AS model
  ))
)
WHERE json_type(config_json, '$.models') = 'array'
  AND json_array_length(json_extract(config_json, '$.models')) > 0;
