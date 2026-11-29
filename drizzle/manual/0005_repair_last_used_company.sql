WITH usable AS (
  SELECT m.user_id, m.company_id,
         row_number() OVER (PARTITION BY m.user_id ORDER BY m.joined_at, m.id) AS rank
  FROM membership m
  JOIN company c ON c.id = m.company_id
  WHERE c.activation_status = 'ACTIVE'
),
repair AS (
  SELECT u.id AS user_id, oldest.company_id
  FROM "user" u
  LEFT JOIN usable oldest ON oldest.user_id = u.id AND oldest.rank = 1
  LEFT JOIN usable current ON current.user_id = u.id AND current.company_id = u.last_used_company_id
  WHERE current.user_id IS NULL
    AND u.last_used_company_id IS DISTINCT FROM oldest.company_id
)
UPDATE "user" u
SET last_used_company_id = repair.company_id
FROM repair
WHERE repair.user_id = u.id;
