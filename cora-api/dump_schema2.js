const sqlite3 = require('sqlite3');
const db = new sqlite3.Database('C:\\Users\\joaop\\OneDrive\\Documentos\\ANTGRAVITY\\renostter-erp\\cora.sqlite', sqlite3.OPEN_READONLY);
db.serialize(() => {
  db.all("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name", (e, rows) => {
    if (e) { console.error(e); process.exit(1); }
    console.log('-- Total tabelas:', rows.length);
    for (const r of rows) {
      console.log('-- ===== ' + r.name + ' =====');
      console.log(r.sql + ';');
      console.log('');
    }
    process.exit(0);
  });
});