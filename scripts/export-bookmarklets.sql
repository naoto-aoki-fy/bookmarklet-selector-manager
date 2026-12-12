-- Encode text as hex so the export preserves quotes, line breaks, Unicode,
-- and NUL bytes without depending on the SQLite CLI's string escaping.
SELECT printf(
  'INSERT INTO bookmarklets (id, title, match_js, code_js, position, created_at, updated_at) VALUES (%d, CAST(X''%s'' AS TEXT), CAST(X''%s'' AS TEXT), CAST(X''%s'' AS TEXT), %d, CAST(X''%s'' AS TEXT), CAST(X''%s'' AS TEXT));',
  id, hex(title), hex(match_js), hex(code_js), position, hex(created_at), hex(updated_at)
)
FROM bookmarklets
ORDER BY id;
